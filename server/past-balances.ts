import type { Pool, PoolClient } from "pg";
import { BAND_BOUNDARIES_ZEC, ZATS_PER_ZEC } from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { ioKeyOf } from "./address-counts";
import { ChainIndexStore } from "./chain-index-store";
import { REORG_DEPTH } from "./follow";
import type { Pacer } from "./job-pacer";
import { rollbackQuietly } from "./pg-pool";
import { pqBalancesAt } from "./pq-balances";

/**
 * Transparent balances in the past: one address at any height, and the rich list at each month's
 * end. Read by `/v1/addresses/{address}/balance` and `/v1/rich-list/months`.
 *
 * A past balance is a sum over the address's own rows up to that height. That is cheap for almost
 * every address and minutes for the busiest, so an address with many rows has a checkpoint about
 * every `CHECKPOINT_ROWS` of them (`address_balance_checkpoint`) and a read sums only what follows
 * the nearest one below. A checkpoint stands at the end of a block at least `REORG_DEPTH` deep, so
 * it never needs taking back by a reorg.
 *
 * An input whose output was not stored when it was ingested names no address and no value until
 * `repairFees` fills it. A checkpoint is never added over one, and the repair drops those above
 * what it fills. A live read cannot see one, so it would overstate that address until the repair;
 * the follower stores blocks in order, which leaves none.
 *
 * The month ends (`rich_list_month`, `rich_list_month_top`) are the live list wound back to the
 * month's last block, and are written only when they add up to the transparent pool the node
 * reported at that same block. The open dataset leaves all of this out: each figure follows from
 * its transparent_io.
 */

export const CHECKPOINT_ROWS = 5_000;
/** The most rows one read sums: several times the distance between checkpoints, for one just due. */
export const BALANCE_MAX_ROWS = 20_000;
/** The holders kept for each month's end. */
export const MONTH_TOP = 1_000;
/** How far back a month's end may be wound from the live list: about a week of blocks. */
export const MONTH_MAX_REWIND = 20_000;
/** Heights per checkpoint pass, and the fewest a pass that runs out of time is cut to. */
const RANGE = 2_000;
const MIN_RANGE = 125;

type Query = Pick<Pool, "query">;

// ------------------------------------------------------------------------------ one address

export interface PastBlock {
  height: number;
  hash: string;
  timestamp: number;
  /** The newest block held when it was read. */
  tip: number;
}

export async function blockAtHeight(pool: Query, height: number): Promise<PastBlock | null> {
  const { rows } = await pool.query<PastBlock>(
    `SELECT height, hash, timestamp, (SELECT max(height) FROM block) AS tip
       FROM block WHERE height = $1`,
    [height],
  );
  return rows[0] ?? null;
}

/** The highest block stamped at or before a moment: the reading `/v1/blocks?at=` gives. */
export async function blockAtTime(pool: Pool, ts: number): Promise<PastBlock | null> {
  const height = await new ChainIndexStore(pool).heightAtOrBefore(ts);
  return height === null ? null : blockAtHeight(pool, height);
}

export type PastBalance =
  | {
      status: "measured";
      balanceZat: number;
      /** The last block at or below the height that touched the address; null when none had. */
      lastChangeHeight: number | null;
    }
  /** More rows than one read sums and no checkpoint near enough, or a row with no known value. */
  | { status: "unmeasured" };

export async function balanceAtHeight(
  pool: Query,
  address: string,
  height: number,
  maxRows: number = BALANCE_MAX_ROWS,
): Promise<PastBalance> {
  const key = ioKeyOf(address);
  const { rows } = await pool.query<{
    base_height: number | null;
    base_zat: string | number;
    read: number;
    unknown: number;
    moved_zat: string | number;
    last_height: number | null;
  }>(
    // The ORDER BY is the index's own, which keeps this a walk of one address's rows.
    `WITH base AS MATERIALIZED (
       SELECT height, balance_zat FROM address_balance_checkpoint
        WHERE address = $1 AND height <= $2 ORDER BY height DESC LIMIT 1
     ), moved AS (
       SELECT io, value_zat, block_height FROM tx_transparent_io
        WHERE ${key.column} = $1 AND block_height <= $2
          AND block_height > COALESCE((SELECT height FROM base), -1)
        ORDER BY block_height DESC LIMIT $3
     )
     SELECT (SELECT height FROM base) AS base_height,
            COALESCE((SELECT balance_zat FROM base), 0)::bigint AS base_zat,
            count(*)::int AS read,
            count(*) FILTER (WHERE value_zat IS NULL)::int AS unknown,
            COALESCE(sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END), 0)::bigint
              AS moved_zat,
            max(block_height) AS last_height
       FROM moved`,
    [key.value, height, maxRows + 1],
  );
  const r = rows[0]!;
  const balanceZat = Number(r.base_zat) + Number(r.moved_zat);
  // A balance below zero is impossible, so it means rows are missing from the index.
  if (r.read > maxRows || r.unknown > 0 || balanceZat < 0) return { status: "unmeasured" };
  return { status: "measured", balanceZat, lastChangeHeight: r.last_height ?? r.base_height };
}

// ------------------------------------------------------------------------------ checkpoints

/** The next checkpoint of every address touched in `$1`..`$2` that has `$3` rows past its last. */
const NEXT_CHECKPOINTS_SQL = `
  WITH touched AS MATERIALIZED (
    SELECT DISTINCT i.address
      FROM tx t JOIN tx_transparent_io i ON i.txid = t.txid
     WHERE t.block_height BETWEEN $1 AND $2 AND t.kind <> 'shielded' AND i.address IS NOT NULL
  ), due AS MATERIALIZED (
    SELECT a.address, COALESCE(c.height, -1) AS base_height, COALESCE(c.balance_zat, 0) AS base_zat,
           n.block_height AS height
      FROM touched a
      LEFT JOIN LATERAL (
        SELECT height, balance_zat FROM address_balance_checkpoint
         WHERE address = a.address ORDER BY height DESC LIMIT 1) c ON TRUE
      JOIN LATERAL (
        SELECT block_height FROM tx_transparent_io
         WHERE address = a.address AND block_height > COALESCE(c.height, -1) AND block_height <= $2
         ORDER BY block_height ASC OFFSET $3::int - 1 LIMIT 1) n ON TRUE
  )
  INSERT INTO address_balance_checkpoint (address, height, balance_zat)
  SELECT d.address, d.height, d.base_zat + s.moved_zat
    FROM due d
    JOIN LATERAL (
      SELECT sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END)::bigint AS moved_zat,
             bool_and(value_zat IS NOT NULL) AS known
        FROM tx_transparent_io
       WHERE address = d.address AND block_height > d.base_height AND block_height <= d.height
    ) s ON s.known`;

const UNRESOLVED_SQL = `
  SELECT i.block_height AS height
    FROM tx t JOIN tx_transparent_io i ON i.txid = t.txid
   WHERE t.block_height BETWEEN $1 AND $2 AND t.kind <> 'shielded'
     AND i.io = 'in' AND i.value_zat IS NULL
   LIMIT 1`;

/**
 * Drop the checkpoints at or above `height` and move the watermark below it, for a repair that has
 * just changed rows there. The tracker adds them again.
 *
 * The watermark first and whatever it says: that waits for a pass still open, so the checkpoints it
 * is adding are there to delete.
 */
export async function dropCheckpointsFrom(db: Query, height: number): Promise<void> {
  await db.query(
    `INSERT INTO address_balance_checkpoint_state AS s (id, scanned_height) VALUES (TRUE, -1)
     ON CONFLICT (id) DO UPDATE SET scanned_height = LEAST(s.scanned_height, $1::int - 1)`,
    [height],
  );
  await db.query("DELETE FROM address_balance_checkpoint WHERE height >= $1", [height]);
}

/**
 * Add the checkpoints due among addresses touched in `lo`..`hi`, and move the watermark there, in
 * one transaction. Refused (null) when the watermark did not stand at `lo - 1`; throws when an
 * input in the range is unresolved, since some address's balance would then miss a payment.
 */
export async function addCheckpoints(
  pool: Pool,
  lo: number,
  hi: number,
  everyRows: number = CHECKPOINT_ROWS,
): Promise<number | null> {
  return inTransaction(pool, async (client) => {
    await client.query("SET LOCAL statement_timeout = '300s'");
    await client.query(
      `INSERT INTO address_balance_checkpoint_state (id, scanned_height) VALUES (TRUE, -1)
       ON CONFLICT (id) DO NOTHING`,
    );
    const moved = await client.query(
      `UPDATE address_balance_checkpoint_state SET scanned_height = $2
        WHERE id AND scanned_height = $1 - 1`,
      [lo, hi],
    );
    if (moved.rowCount !== 1) return null;
    const { rows: loose } = await client.query<{ height: number }>(UNRESOLVED_SQL, [lo, hi]);
    if (loose[0]) throw new Error(`an input at block ${loose[0].height} is unresolved`);
    let added = 0;
    for (;;) {
      const { rowCount } = await client.query(NEXT_CHECKPOINTS_SQL, [lo, hi, everyRows]);
      if (!rowCount) return added;
      added += rowCount;
    }
  });
}

// ------------------------------------------------------------------------------ month ends

const BOUNDS_ZAT = BAND_BOUNDARIES_ZEC.map((z) => z * ZATS_PER_ZEC);

/** The first second of the month after `YYYY-MM-01`. */
function monthEndTs(month: string): number {
  return Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1) / 1000;
}

/** The newest finished month as `YYYY-MM-01`. */
export function lastFinishedMonth(nowSec: number): string {
  const d = new Date(nowSec * 1000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
}

export type MonthEndOutcome = "written" | "waiting" | "too-late";

/**
 * Write one month's end: the live list wound back to the month's highest block. "waiting" until
 * that block is `REORG_DEPTH` deep and the list has reached it; "too-late" when the list has moved
 * too far past it to wind back. Throws, writing nothing, when the balances do not add up to the
 * transparent pool at that block.
 */
export async function writeMonthEnd(pool: Pool, month: string): Promise<MonthEndOutcome> {
  return inTransaction(pool, async (client) => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL statement_timeout = '300s'");
    await client.query("SET LOCAL work_mem = '128MB'");
    const end = monthEndTs(month);
    const { rows: at } = await client.query<{
      height: number | null;
      pool_zat: string | number | null;
      list_height: number | null;
      unattributed_zat: string | number;
      later: boolean;
    }>(
      `WITH e AS (
         SELECT max(height) AS height FROM block
          WHERE timestamp >= $1::bigint - $2::bigint AND timestamp < $1::bigint)
       SELECT e.height, b.transparent_pool_zat AS pool_zat, m.computed_height AS list_height,
              m.unattributed_zat,
              -- Only once a later block is as deep: header times are the miners' own.
              EXISTS (SELECT 1 FROM block n WHERE n.height = e.height + 1) AS later
         FROM e LEFT JOIN block b ON b.height = e.height
         LEFT JOIN chain_rich_list_meta m ON TRUE`,
      [end, DAY_SECONDS],
    );
    const a = at[0]!;
    if (a.height === null || a.list_height === null || !a.later) return "waiting";
    const height = a.height;
    if (a.list_height < height + REORG_DEPTH) return "waiting";
    if (a.list_height > height + MONTH_MAX_REWIND) return "too-late";

    await client.query(
      `CREATE TEMP TABLE month_delta ON COMMIT DROP AS
       SELECT i.address, sum(CASE WHEN i.io = 'out' THEN i.value_zat ELSE -i.value_zat END)::bigint
                AS zat, bool_or(i.value_zat IS NULL) AS unknown
         FROM tx t JOIN tx_transparent_io i ON i.txid = t.txid
        WHERE t.block_height > $1 AND t.block_height <= $2 AND t.kind <> 'shielded'
        GROUP BY i.address`,
      [height, a.list_height],
    );
    const { rows: loose } = await client.query<{ zat: string | number; unknown: boolean }>(
      `SELECT COALESCE(sum(zat) FILTER (WHERE address IS NULL), 0)::bigint AS zat,
              COALESCE(bool_or(unknown), FALSE) AS unknown FROM month_delta`,
    );
    if (loose[0]!.unknown) throw new Error(`a value is unknown above block ${height}`);
    await client.query(
      `CREATE TEMP TABLE month_balance ON COMMIT DROP AS
       SELECT COALESCE(b.address, d.address) COLLATE "C" AS address,
              COALESCE(b.balance_zat, 0) - COALESCE(d.zat, 0) AS balance_zat
         FROM chain_address_balance b
         FULL JOIN (SELECT address, zat FROM month_delta WHERE address IS NOT NULL) d
           ON d.address = b.address
        WHERE COALESCE(b.balance_zat, 0) - COALESCE(d.zat, 0) <> 0`,
    );
    // Post-quantum outputs name a lock, so the list's own total counts them as unattributed.
    const pq = await pqBalancesAt(client, height);
    for (const h of pq) {
      await client.query("INSERT INTO month_balance VALUES ($1, $2)", [h.address, h.balanceZat]);
    }
    const unattributed =
      Number(a.unattributed_zat) -
      Number(loose[0]!.zat) -
      pq.reduce((sum, h) => sum + h.balanceZat, 0);
    const { rows: sums } = await client.query<{ held: string | number; lowest: string | number }>(
      `SELECT COALESCE(sum(balance_zat), 0)::bigint AS held,
              COALESCE(min(balance_zat), 0)::bigint AS lowest FROM month_balance`,
    );
    const held = Number(sums[0]!.held);
    if (a.pool_zat === null || held + unattributed !== Number(a.pool_zat)) {
      throw new Error(`balances at block ${height} do not add up to the transparent pool`);
    }
    if (Number(sums[0]!.lowest) < 0) throw new Error(`a balance at block ${height} is below zero`);

    await client.query("DELETE FROM rich_list_month_top WHERE month = $1::date", [month]);
    await client.query("DELETE FROM rich_list_month WHERE month = $1::date", [month]);
    await client.query(
      `INSERT INTO rich_list_month_top (month, position, address, balance_zat)
       SELECT $1::date, row_number() OVER (ORDER BY balance_zat DESC, address), address, balance_zat
         FROM month_balance ORDER BY balance_zat DESC, address LIMIT $2`,
      [month, MONTH_TOP],
    );
    await client.query(
      `WITH bands AS (
         SELECT width_bucket(balance_zat, $4::bigint[]) AS band, count(*)::int AS addresses,
                sum(balance_zat)::bigint AS zat FROM month_balance GROUP BY 1
       ), every AS (
         SELECT n, COALESCE(b.addresses, 0) AS addresses, COALESCE(b.zat, 0) AS zat
           FROM generate_series(1, cardinality($4::bigint[])) n LEFT JOIN bands b ON b.band = n
       )
       INSERT INTO rich_list_month
         (month, height, unattributed_zat, band_addresses, band_zat, top10_zat, top100_zat, top1000_zat)
       SELECT $1::date, $2, $3::bigint, array_agg(addresses ORDER BY n), array_agg(zat ORDER BY n),
              (SELECT COALESCE(sum(balance_zat), 0) FROM rich_list_month_top
                WHERE month = $1::date AND position <= 10),
              (SELECT COALESCE(sum(balance_zat), 0) FROM rich_list_month_top
                WHERE month = $1::date AND position <= 100),
              (SELECT COALESCE(sum(balance_zat), 0) FROM rich_list_month_top WHERE month = $1::date)
         FROM every`,
      [month, height, unattributed, BOUNDS_ZAT],
    );
    return "written";
  });
}

export interface MonthEnd {
  /** The month's first day, `YYYY-MM-01`. */
  month: string;
  height: number;
  unattributedZat: number;
  /** By `BAND_BOUNDARIES_ZEC`: each band's addresses and what they hold. */
  bands: { fromZat: number; addresses: number; totalZat: number }[];
  topZat: { count: number; totalZat: number }[];
}

/** Month ends in the half-open range of months, oldest first. */
export async function loadMonthEnds(pool: Query, from: string, to: string): Promise<MonthEnd[]> {
  const { rows } = await pool.query<{
    month: string;
    height: number;
    unattributed_zat: string | number;
    band_addresses: number[];
    band_zat: (string | number)[];
    top10_zat: string | number;
    top100_zat: string | number;
    top1000_zat: string | number;
  }>(
    `SELECT to_char(month, 'YYYY-MM-DD') AS month, height, unattributed_zat, band_addresses,
            band_zat, top10_zat, top100_zat, top1000_zat
       FROM rich_list_month WHERE month >= $1::date AND month < $2::date ORDER BY month`,
    [from, to],
  );
  return rows.map((r) => ({
    month: r.month,
    height: r.height,
    unattributedZat: Number(r.unattributed_zat),
    bands: BOUNDS_ZAT.map((fromZat, i) => ({
      fromZat,
      addresses: r.band_addresses[i]!,
      totalZat: Number(r.band_zat[i]!),
    })),
    topZat: [
      { count: 10, totalZat: Number(r.top10_zat) },
      { count: 100, totalZat: Number(r.top100_zat) },
      { count: 1000, totalZat: Number(r.top1000_zat) },
    ],
  }));
}

export interface MonthHolder {
  rank: number;
  address: string;
  balanceZat: number;
}

export async function loadMonthTop(
  pool: Query,
  month: string,
  after: number,
  limit: number,
): Promise<MonthHolder[]> {
  const { rows } = await pool.query<{
    position: number;
    address: string;
    balance_zat: string | number;
  }>(
    `SELECT position, address, balance_zat FROM rich_list_month_top
      WHERE month = $1::date AND position > $2 ORDER BY position LIMIT $3`,
    [month, after, limit],
  );
  return rows.map((r) => ({
    rank: r.position,
    address: r.address,
    balanceZat: Number(r.balance_zat),
  }));
}

// ------------------------------------------------------------------------------ keeping up

export interface PastBalancesTrackerDeps {
  pool: Pool;
  pacer: () => Pacer;
  log: (line: string) => void;
  /** Whether the checkpoints may be walked now: a first pass is the whole io table. */
  ready?: () => Promise<boolean>;
  now?: () => number;
}

/** Adds checkpoints as blocks settle and each month's end once it is over. The primary only. */
export class PastBalancesTracker {
  #running = false;
  #tooLate: string | null = null;
  constructor(private readonly deps: PastBalancesTrackerDeps) {}

  async refresh(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      // Apart, so one that fails does not keep the other from being kept.
      const passes = await Promise.allSettled([this.#monthEnd(), this.#checkpoints()]);
      for (const p of passes) if (p.status === "rejected") throw p.reason;
    } finally {
      this.#running = false;
    }
  }

  async #monthEnd(): Promise<void> {
    const { pool, log } = this.deps;
    const month = lastFinishedMonth(Math.floor((this.deps.now ?? Date.now)() / 1000));
    const { rows } = await pool.query("SELECT 1 FROM rich_list_month WHERE month = $1::date", [
      month,
    ]);
    if (rows.length > 0) return;
    const outcome = await writeMonthEnd(pool, month);
    if (outcome === "written") log(`rich list: wrote the end of ${month}`);
    if (outcome === "too-late" && this.#tooLate !== month) {
      this.#tooLate = month;
      log(`rich list: too late to wind the list back to the end of ${month}; load it instead`);
    }
  }

  async #checkpoints(): Promise<void> {
    const { pool, log } = this.deps;
    const now = this.deps.now ?? Date.now;
    const { rows } = await pool.query<{ scanned: number | null; tip: number | null }>(
      `SELECT (SELECT scanned_height FROM address_balance_checkpoint_state WHERE id) AS scanned,
              (SELECT max(height) FROM block) AS tip`,
    );
    const tip = rows[0]?.tip ?? null;
    if (tip === null) return;
    const target = tip - REORG_DEPTH;
    let scanned = rows[0]!.scanned ?? -1;
    // A full range at a time: a checkpoint is due every few thousand rows, not every block.
    if (target - scanned < RANGE) return;
    if (this.deps.ready && !(await this.deps.ready())) return;
    const pacer = this.deps.pacer();
    await pacer.preflight();
    let range = RANGE;
    while (target - scanned >= range) {
      const started = now();
      let added: number | null;
      try {
        added = await addCheckpoints(pool, scanned + 1, scanned + range);
      } catch (error) {
        if (!isTimeout(error) || range <= MIN_RANGE) throw error;
        range = Math.floor(range / 2);
        continue;
      }
      if (added === null) return;
      scanned += range;
      if ((await pacer.afterUnit(now() - started)) === "abort") {
        log(`address checkpoints: paused at ${scanned}, ingestion is behind`);
        return;
      }
    }
  }

  start(intervalMs = 10 * 60 * 1000): () => void {
    const run = (): void => {
      void this.refresh().catch((e: unknown) => {
        this.deps.log(`past balances: pass failed, will retry — ${String(e)}`);
      });
    };
    run();
    const timer = setInterval(run, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}

/** Postgres cancelled the statement for running too long. */
const isTimeout = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "57014";

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}
