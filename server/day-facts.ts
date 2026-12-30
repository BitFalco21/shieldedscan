import type { Pool, PoolClient } from "pg";
import {
  LARGEST_MAX,
  OUTPUT_TYPES,
  VALUE_EDGES_ZAT,
  type LargestMeasure,
  type OutputType,
} from "@/domain/day-facts";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { BOUNDARY_MOVES_CTES } from "./boundary-daily";
import type { Pacer } from "./job-pacer";
import { rollbackQuietly } from "./pg-pool";
import { chainDayExtent } from "./pool-usage";
import { PUBLIC_VALUE_SQL } from "./value-extremes";

/**
 * What each UTC day held that no other table states: blocks and the time between them, transaction
 * versions, output types, the largest transactions and how many reached each amount (tables in
 * `schema.sql`). Read by `/v1/analytics/blocks`, `/tx-versions`, `/output-types` and `/largest`.
 *
 * Every figure derives from rows the follower already writes, so the API's primary keeps these
 * tables and the follower is untouched. The open dataset leaves them out: each follows from its
 * blocks, transactions and transparent_io. A day's rows are deleted and rewritten in one transaction:
 * a recompute after a reorg can remove a row, which an upsert would leave behind.
 */

/** One row past what an answer lists, so a tie at its last place is seen. */
export const LARGEST_STORED = LARGEST_MAX + 1;

/** The `floor_zat` of transactions whose public value the index cannot state. */
export const UNSTATED_FLOOR = -1;

/**
 * How long after its end a day may still gain a block: miners may stamp one up to two hours ahead,
 * and a day is only as whole as the chain was indexed when it was counted. Measured against the
 * newest block then, never the clock, so a day counted while ingestion had stopped is not settled.
 */
export const DAY_SETTLE_SECONDS = 3 * 3_600;
const SETTLED_FROM_SQL = `EXTRACT(EPOCH FROM day)::bigint + ${DAY_SECONDS + DAY_SETTLE_SECONDS}`;

/** A stored day's midnight and the time of the newest block when it was counted. */
export interface CountedDay {
  day: number;
  countedThrough: number;
}

export const isSettled = (d: CountedDay): boolean =>
  d.countedThrough >= d.day + DAY_SECONDS + DAY_SETTLE_SECONDS;

/** The columns of one row of block facts. */
const BLOCK_FACTS_COLUMNS = `blocks, first_height, last_height, transparent_txs, mixed_txs,
  shielded_txs, fees_zat, fee_blocks, intervals, sum_seconds, max_seconds, max_height, max_ties,
  over_600, over_1800, over_3600`;

/**
 * Block facts per bucket, `$1`/`$2` the window's half-open unix-second edges and `bucket` an
 * expression over a block `b`. The stored days and a window read live share it, so they cannot
 * disagree. An interval is read by height, never by time order: a block's parent is the block below
 * it, and header times are the miners' own.
 */
export function blockFactsSql(bucket: string): string {
  return `
  WITH i AS (
    SELECT ${bucket} AS bucket, b.height, b.transparent_tx_count, b.mixed_tx_count,
           b.shielded_tx_count, b.total_fee_zat, (b.timestamp - p.timestamp)::int AS seconds
      FROM block b LEFT JOIN block p ON p.height = b.height - 1
     WHERE b.timestamp >= $1::bigint AND b.timestamp < $2::bigint
  ), m AS (SELECT bucket, max(seconds) AS longest FROM i GROUP BY bucket)
  SELECT i.bucket, count(*)::int AS blocks, min(height) AS first_height, max(height) AS last_height,
         sum(transparent_tx_count)::int AS transparent_txs, sum(mixed_tx_count)::int AS mixed_txs,
         sum(shielded_tx_count)::int AS shielded_txs,
         COALESCE(sum(total_fee_zat), 0)::bigint AS fees_zat, count(total_fee_zat)::int AS fee_blocks,
         count(seconds)::int AS intervals, COALESCE(sum(seconds), 0)::bigint AS sum_seconds,
         max(longest) AS max_seconds, min(height) FILTER (WHERE seconds = longest) AS max_height,
         count(*) FILTER (WHERE seconds = longest)::int AS max_ties,
         count(*) FILTER (WHERE seconds > 600)::int AS over_600,
         count(*) FILTER (WHERE seconds > 1800)::int AS over_1800,
         count(*) FILTER (WHERE seconds > 3600)::int AS over_3600
    FROM i JOIN m USING (bucket) GROUP BY i.bucket ORDER BY i.bucket`;
}

const BLOCKS_DAY_SQL = `
  INSERT INTO block_facts_daily (day, ${BLOCK_FACTS_COLUMNS}, counted_through)
  SELECT bucket, ${BLOCK_FACTS_COLUMNS},
         (SELECT timestamp FROM block ORDER BY height DESC LIMIT 1)
    FROM (${blockFactsSql("$3::date")}) f`;

const VERSIONS_DAY_SQL = `
  INSERT INTO tx_version_daily (day, version, kind, txs)
  SELECT $3::date, version, kind, count(*)
    FROM tx
   WHERE block_height IS NOT NULL AND timestamp >= $1::bigint AND timestamp < $2::bigint
   GROUP BY version, kind`;

const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(", ");

/**
 * The day's outputs by type, its largest transactions and its value bands, from one read of its
 * transparent rows. A transparent value is what `/v1`'s record measures: what the transaction paid
 * to transparent outputs, change included, or what it spent from them when it paid none. A coinbase creates value rather than moving it, so it
 * has output types and no value.
 */
const VALUES_DAY_SQL = `
  WITH t AS MATERIALIZED (
    SELECT txid, kind, block_height FROM tx
     WHERE block_height IS NOT NULL AND kind <> 'shielded'
       AND timestamp >= $1::bigint AND timestamp < $2::bigint
  ), i AS MATERIALIZED (
    SELECT t.txid, t.kind, t.block_height, x.io, x.value_zat, x.script_type
      FROM t JOIN tx_transparent_io x ON x.txid = t.txid
  ), types AS (
    INSERT INTO output_type_daily (day, script_type, kind, outputs, txs)
    SELECT $3::date,
           CASE WHEN script_type IN (${quoted(OUTPUT_TYPES)}) THEN script_type ELSE 'other' END,
           kind, count(*), count(DISTINCT txid)
      FROM i WHERE io = 'out' GROUP BY 2, 3
  ), ${BOUNDARY_MOVES_CTES}, v AS MATERIALIZED (
    SELECT 'transparent' AS measure, i.txid, i.kind, i.block_height,
           (${PUBLIC_VALUE_SQL})::bigint AS zat
      FROM i WHERE i.kind <> 'coinbase' GROUP BY i.txid, i.kind, i.block_height
    UNION ALL
    SELECT what, txid, kind, block_height, amt FROM moves WHERE what <> 'indeterminate'
  ), bands AS (
    INSERT INTO value_band_daily (day, measure, floor_zat, txs)
    SELECT $3::date, measure,
           CASE WHEN zat IS NULL THEN ${UNSTATED_FLOOR}
                ELSE COALESCE((ARRAY[0, ${VALUE_EDGES_ZAT.join(", ")}]::bigint[])
                              [width_bucket(zat, ARRAY[0, ${VALUE_EDGES_ZAT.join(", ")}]::bigint[])],
                              ${UNSTATED_FLOOR}) END,
           count(*)
      FROM v GROUP BY 2, 3
  )
  INSERT INTO largest_tx_daily (day, measure, rank, txid, block_height, kind, value_zat)
  SELECT $3::date, measure, n, txid, block_height, kind, zat
    FROM (SELECT *, row_number() OVER (PARTITION BY measure ORDER BY zat DESC, txid) AS n
            FROM v WHERE zat IS NOT NULL) r
   WHERE n <= ${LARGEST_STORED}`;

const TABLES = [
  "block_facts_daily",
  "tx_version_daily",
  "output_type_daily",
  "largest_tx_daily",
  "value_band_daily",
] as const;

async function writeDay(client: PoolClient, dayStart: number): Promise<void> {
  const day = utcDayFromSeconds(dayStart);
  const edges = [dayStart, dayStart + DAY_SECONDS, day];
  for (const table of TABLES) await client.query(`DELETE FROM ${table} WHERE day = $1`, [day]);
  await client.query(BLOCKS_DAY_SQL, edges);
  await client.query(VERSIONS_DAY_SQL, edges);
  await client.query(VALUES_DAY_SQL, edges);
}

/** (Re)compute one UTC day (its midnight in unix seconds), all five tables or none. */
export async function computeDayFacts(pool: Pool, dayStart: number): Promise<void> {
  const client = await pool.connect();
  try {
    // One snapshot for the three statements, so a block stored between them is in all or none.
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL work_mem = '64MB'");
    // Above the pool's: the heaviest days take tens of seconds when nothing of them is cached.
    await client.query("SET LOCAL statement_timeout = '180s'");
    await writeDay(client, dayStart);
    await client.query("COMMIT");
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

/** The newest three days (reorgs and late blocks still change them), then the days missing or not settled, newest first. */
export async function dayFactsToCompute(
  pool: Pool,
  first: number,
  last: number,
): Promise<number[]> {
  const { rows } = await pool.query<{ day: string }>(
    `SELECT EXTRACT(EPOCH FROM day)::bigint::text AS day FROM block_facts_daily
      WHERE counted_through >= ${SETTLED_FROM_SQL}`,
  );
  const done = new Set(rows.map((r) => Number(r.day)));
  const days: number[] = [];
  for (let d = last; d >= first; d -= DAY_SECONDS) {
    if (d >= last - 2 * DAY_SECONDS || !done.has(d)) days.push(d);
  }
  return days;
}

export interface DayFactsTrackerDeps {
  pool: Pool;
  /** A fresh pacer per pass, so a pass that aborted on a stall starts the next one clean. */
  pacer: () => Pacer;
  log: (m: string) => void;
  now?: () => number;
  /** False while another pass over the whole chain is running: one at a time beside ingestion. */
  ready?: () => Promise<boolean>;
}

/**
 * Keeps the tables current: on start, then every ten minutes. On an empty table the first pass is
 * the whole chain, paced; a pass the pacer stops resumes from the days still missing.
 */
export class DayFactsTracker {
  #running = false;
  constructor(private readonly deps: DayFactsTrackerDeps) {}

  async refresh(): Promise<{ computed: number; aborted: boolean }> {
    if (this.#running) return { computed: 0, aborted: false };
    this.#running = true;
    const { pool, log } = this.deps;
    const now = this.deps.now ?? Date.now;
    try {
      const extent = await chainDayExtent(pool, Math.floor(now() / 1000));
      if (extent === null) return { computed: 0, aborted: false };
      let days = await dayFactsToCompute(pool, extent.first, extent.last);
      // The newest days are kept whatever else runs; only the walk behind them waits its turn.
      if (days.length > 3 && (await this.deps.ready?.()) === false) days = days.slice(0, 3);
      const pacer = this.deps.pacer();
      await pacer.preflight();
      let computed = 0;
      for (const d of days) {
        const started = now();
        await computeDayFacts(pool, d);
        computed += 1;
        if ((await pacer.afterUnit(now() - started)) === "abort") {
          log(`day facts: paused after ${computed} days, ingestion is behind`);
          return { computed, aborted: true };
        }
      }
      if (days.length > 3) log(`day facts: computed ${computed} days`);
      return { computed, aborted: false };
    } finally {
      this.#running = false;
    }
  }

  start(intervalMs = 10 * 60 * 1000): () => void {
    const run = (): void => {
      void this.refresh().catch((e: unknown) => {
        this.deps.log(`day facts: pass failed, will retry — ${String(e)}`);
      });
    };
    run();
    const timer = setInterval(run, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}

// ------------------------------------------------------------------------------ reading

/** Blocks over a period: counts and sums, and the longest time between two of them. */
export interface BlockFacts {
  blocks: number;
  firstHeight: number;
  lastHeight: number;
  transparentTxs: number;
  mixedTxs: number;
  shieldedTxs: number;
  feesZat: number;
  /** The blocks whose fees are known, which `feesZat` is over. */
  feeBlocks: number;
  /** The blocks with a parent on record; `sumSeconds` is over these. */
  intervals: number;
  sumSeconds: number;
  /** Null when no block of the period has a parent on record. */
  longest: { seconds: number; height: number; ties: number } | null;
  over600: number;
  over1800: number;
  over3600: number;
}

function blockFacts(r: Record<string, string | number | null>): BlockFacts {
  const n = (key: string) => Number(r[key]!);
  return {
    blocks: n("blocks"),
    firstHeight: n("first_height"),
    lastHeight: n("last_height"),
    transparentTxs: n("transparent_txs"),
    mixedTxs: n("mixed_txs"),
    shieldedTxs: n("shielded_txs"),
    feesZat: n("fees_zat"),
    feeBlocks: n("fee_blocks"),
    intervals: n("intervals"),
    sumSeconds: n("sum_seconds"),
    longest:
      r.max_seconds === null
        ? null
        : { seconds: n("max_seconds"), height: n("max_height"), ties: n("max_ties") },
    over600: n("over_600"),
    over1800: n("over_1800"),
    over3600: n("over_3600"),
  };
}

/** Several periods as one, or null for none. Every field adds up except the longest interval. */
export function mergeBlockFacts(rows: readonly BlockFacts[]): BlockFacts | null {
  const [first, ...rest] = rows;
  if (first === undefined) return null;
  return rest.reduce<BlockFacts>((a, b) => {
    const [x, y] = [a.longest, b.longest];
    const longest =
      x === null || y === null
        ? (x ?? y)
        : x.seconds === y.seconds
          ? { ...x, height: Math.min(x.height, y.height), ties: x.ties + y.ties }
          : x.seconds > y.seconds
            ? x
            : y;
    return {
      blocks: a.blocks + b.blocks,
      firstHeight: Math.min(a.firstHeight, b.firstHeight),
      lastHeight: Math.max(a.lastHeight, b.lastHeight),
      transparentTxs: a.transparentTxs + b.transparentTxs,
      mixedTxs: a.mixedTxs + b.mixedTxs,
      shieldedTxs: a.shieldedTxs + b.shieldedTxs,
      feesZat: a.feesZat + b.feesZat,
      feeBlocks: a.feeBlocks + b.feeBlocks,
      intervals: a.intervals + b.intervals,
      sumSeconds: a.sumSeconds + b.sumSeconds,
      longest,
      over600: a.over600 + b.over600,
      over1800: a.over1800 + b.over1800,
      over3600: a.over3600 + b.over3600,
    };
  }, first);
}

export interface BlockFactsAt extends BlockFacts {
  /** Unix seconds of the bucket's start. */
  start: number;
}

export type BlockFactsDay = BlockFactsAt & CountedDay;

/** Every stored day, oldest first: about four thousand rows, read into a memo. */
export async function loadBlockFactsDays(pool: Pool): Promise<BlockFactsDay[]> {
  const { rows } = await pool.query<Record<string, string | number | null>>(
    `SELECT EXTRACT(EPOCH FROM day)::bigint AS bucket, counted_through, ${BLOCK_FACTS_COLUMNS}
       FROM block_facts_daily ORDER BY day`,
  );
  return rows.map((r) => ({
    start: Number(r.bucket),
    day: Number(r.bucket),
    countedThrough: Number(r.counted_through),
    ...blockFacts(r),
  }));
}

export interface LiveBlockFacts {
  rows: BlockFactsAt[];
  /** The newest block's time, or null while there is no block. */
  tip: number | null;
  /**
   * The median time of the newest eleven blocks. Consensus makes every later block's time greater,
   * so nothing stamped up to here can still arrive, short of a reorg.
   */
  settledTo: number;
}

/**
 * The same read live from the blocks, in buckets of `seconds`, for a window short enough. One
 * statement, so the figures and how far they reach come from the same blocks.
 */
export async function loadBlockFactsWindow(
  pool: Pool,
  fromTs: number,
  toTs: number,
  seconds: number,
): Promise<LiveBlockFacts> {
  const size = Math.trunc(seconds);
  const { rows } = await pool.query<Record<string, string | number | null>>(
    `SELECT n.tip, n.settled_to, f.*
       FROM (SELECT (array_agg(timestamp ORDER BY height DESC))[1] AS tip,
                    percentile_disc(0.5) WITHIN GROUP (ORDER BY timestamp) AS settled_to
               FROM (SELECT height, timestamp FROM block ORDER BY height DESC LIMIT 11) b) n
       LEFT JOIN (${blockFactsSql(`(b.timestamp / ${size}) * ${size}`)}) f ON TRUE
      ORDER BY f.bucket`,
    [fromTs, toTs],
  );
  const tip = rows[0]?.tip ?? null;
  return {
    rows: rows
      .filter((r) => r.bucket !== null)
      .map((r) => ({ start: Number(r.bucket), ...blockFacts(r) })),
    tip: tip === null ? null : Number(tip),
    settledTo: Number(rows[0]?.settled_to ?? 0),
  };
}

export interface VersionDayRow extends CountedDay {
  version: number;
  kind: string;
  txs: number;
}

export async function loadVersionDays(pool: Pool): Promise<VersionDayRow[]> {
  const { rows } = await pool.query<Record<string, string | number>>(
    `SELECT EXTRACT(EPOCH FROM day)::bigint AS day, counted_through, version, kind, txs
       FROM tx_version_daily JOIN block_facts_daily USING (day) ORDER BY day, version, kind`,
  );
  return rows.map((r) => ({
    day: Number(r.day),
    countedThrough: Number(r.counted_through),
    version: Number(r.version),
    kind: String(r.kind),
    txs: Number(r.txs),
  }));
}

export interface OutputTypeDayRow extends CountedDay {
  type: OutputType;
  kind: string;
  outputs: number;
  txs: number;
}

export async function loadOutputTypeDays(pool: Pool): Promise<OutputTypeDayRow[]> {
  const { rows } = await pool.query<Record<string, string | number>>(
    `SELECT EXTRACT(EPOCH FROM day)::bigint AS day, counted_through, script_type, kind, outputs, txs
       FROM output_type_daily JOIN block_facts_daily USING (day) ORDER BY day, script_type, kind`,
  );
  return rows.map((r) => ({
    day: Number(r.day),
    countedThrough: Number(r.counted_through),
    type: r.script_type as OutputType,
    kind: String(r.kind),
    outputs: Number(r.outputs),
    txs: Number(r.txs),
  }));
}

export interface LargestTx {
  txid: string;
  height: number;
  timestamp: number;
  kind: string;
  valueZat: number;
}

export interface LargestWindow {
  /** Up to `limit + 1` rows: the last is there to show a tie at the cut-off. */
  rows: LargestTx[];
  bands: { floorZat: number; txs: number }[];
  /** The newest day counted, unix seconds, or null while none is. */
  newest: number | null;
  /** The window's days that are counted. */
  days: CountedDay[];
}

/**
 * The window's largest by `measure`, and its bands, in one snapshot. Exact for up to
 * `LARGEST_STORED` rows, since a window's largest are among its days' largest. `$2`/`$3` are days,
 * the second exclusive.
 */
export async function loadLargest(
  pool: Pool,
  measure: LargestMeasure,
  from: string,
  to: string,
  limit: number,
): Promise<LargestWindow> {
  const { rows } = await pool.query<{
    newest: string | null;
    days: { day: number; countedThrough: number }[] | null;
    rows: { txid: string; height: number; timestamp: number; kind: string; zat: string }[] | null;
    bands: { floor: string; txs: number }[] | null;
  }>(
    `SELECT (SELECT EXTRACT(EPOCH FROM max(day))::bigint FROM block_facts_daily) AS newest,
            (SELECT json_agg(json_build_object('day', EXTRACT(EPOCH FROM day)::bigint,
                                               'countedThrough', counted_through) ORDER BY day)
               FROM block_facts_daily WHERE day >= $2::date AND day < $3::date) AS days,
            (SELECT json_agg(r ORDER BY r.v DESC, r.txid) FROM (
               SELECT l.txid, l.block_height AS height, b.timestamp, l.kind,
                      l.value_zat::text AS zat, l.value_zat AS v
                 FROM (SELECT * FROM largest_tx_daily
                        WHERE measure = $1 AND day >= $2::date AND day < $3::date AND rank <= $4
                        ORDER BY value_zat DESC, txid LIMIT $4) l
                 JOIN block b ON b.height = l.block_height) r) AS rows,
            (SELECT json_agg(b ORDER BY b.floor_zat) FROM (
               SELECT floor_zat, floor_zat::text AS floor, sum(txs)::int AS txs FROM value_band_daily
                WHERE measure = $1 AND day >= $2::date AND day < $3::date
                GROUP BY floor_zat) b) AS bands`,
    [measure, from, to, Math.min(limit + 1, LARGEST_STORED)],
  );
  const r = rows[0]!;
  return {
    newest: r.newest === null ? null : Number(r.newest),
    days: r.days ?? [],
    rows: (r.rows ?? []).map((x) => ({
      txid: x.txid,
      height: x.height,
      timestamp: Number(x.timestamp),
      kind: x.kind,
      valueZat: Number(x.zat),
    })),
    bands: (r.bands ?? []).map((x) => ({ floorZat: Number(x.floor), txs: x.txs })),
  };
}
