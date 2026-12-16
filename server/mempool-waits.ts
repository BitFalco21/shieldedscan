import type { Pool, PoolClient } from "pg";
import {
  MEMPOOL_FEE_TIER_EDGES_ZAT,
  MEMPOOL_UNCOVERED_REASONS,
  ZIP317_GRACE_ACTIONS,
  type MempoolFeeTier,
  type MempoolUncoveredReason,
} from "@/domain";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { REORG_DEPTH } from "./follow";
import { rollbackQuietly } from "./pg-pool";

/**
 * One UTC day of mempool waits, from the recorder's tables and the chain index into the
 * `mempool_wait_*` tables (`schema.sql`, where the coverage rules are stated). The denominator is
 * the chain's: every block of the day is walked by height, whatever the recorder saw, and each is
 * covered or left out for a stated reason.
 */

/** Bumped when a rule changes: every day under another version is recomputed. */
export const MEMPOOL_WAIT_DEFINITION = 1;

/** How long before a block the watch must have run, and how late our index may have stored it. */
export const COVER_SEC = 15;
/** A block seen up to this long before its transaction is one clock's rounding; more is not. */
export const CLAMP_SEC = 3;
/** How far around a day's edge the recorder's own stamps are looked for. */
const EDGE_SLACK_SEC = 3_600;
/** The most blocks a first day is looked for within, so a chain without stamps is never walked. */
const FIRST_DAY_SPAN = 20_000;

/** The fee tier of a `mempool_tx` row: multiplied out, never a division that rounds. */
export function feeTierSql(m: string): string {
  const actions = `GREATEST(${ZIP317_GRACE_ACTIONS}, ${m}.logical_actions)`;
  return `CASE
    WHEN ${m}.fee_zat IS NULL OR ${m}.logical_actions IS NULL THEN 'unknown'
    WHEN ${m}.fee_zat < ${MEMPOOL_FEE_TIER_EDGES_ZAT.low}::bigint * ${actions} THEN 'under-1000'
    WHEN ${m}.fee_zat < ${MEMPOOL_FEE_TIER_EDGES_ZAT.high}::bigint * ${actions} THEN '1000-4999'
    ELSE '5000-plus' END`;
}

/**
 * Each block of heights `$1`..`$2` and whether it is covered. `$3`/`$4` are the day's edges, which
 * only narrow the spans read. The states are the domain's reasons, plus `covered`.
 */
const BLOCK_STATES = `
  WITH spans AS MATERIALIZED (
    SELECT started_at, ended_at FROM mempool_watch_coverage
     WHERE ended_at >= $3::bigint - ${EDGE_SLACK_SEC} AND started_at <= $4::bigint + ${EDGE_SLACK_SEC}
  ), b AS MATERIALIZED (
    SELECT b.height, b.received_at, s.seen_at,
           EXISTS (SELECT 1 FROM spans w
                    WHERE w.started_at <= LEAST(b.received_at, s.seen_at) - ${COVER_SEC}
                      AND w.ended_at >= GREATEST(b.received_at, s.seen_at)) AS watched
      FROM block b LEFT JOIN mempool_tip_seen s ON s.hash = b.hash
     WHERE b.height BETWEEN $1 AND $2
  ), states AS MATERIALIZED (
    SELECT height, seen_at,
           CASE WHEN received_at IS NULL THEN 'noStamp'
                WHEN seen_at IS NULL THEN CASE WHEN watched THEN 'tipNotSeen' ELSE 'notWatching' END
                WHEN received_at - seen_at > ${COVER_SEC} THEN 'lateIndexing'
                WHEN NOT watched THEN 'notWatching'
                ELSE 'covered' END AS state
      FROM b
  )`;

export const BLOCK_STATES_SQL = `${BLOCK_STATES}
  SELECT state, count(*)::int AS n FROM states GROUP BY state`;

/** Every non-coinbase transaction of those blocks, counted by what is known of its wait. */
export const DAY_WAITS_SQL = `${BLOCK_STATES}, t AS (
    SELECT st.state, x.kind, ${feeTierSql("m")} AS fee_tier,
           CASE WHEN st.state <> 'covered' THEN 'uncovered'
                WHEN m.txid IS NULL THEN 'unseen'
                WHEN m.censored_reason IS NOT NULL THEN 'censored'
                WHEN m.first_seen IS NULL OR m.entry_height IS NULL
                  OR m.entry_height >= st.height
                  OR st.seen_at - m.first_seen < -${CLAMP_SEC} THEN 'inconsistent'
                ELSE 'measured' END AS outcome,
           GREATEST(0, st.seen_at - m.first_seen)::int AS wait_s,
           st.height - m.entry_height AS blocks_waited
      FROM states st
      JOIN tx x ON x.block_height = st.height AND x.kind <> 'coinbase'
      LEFT JOIN mempool_tx m ON m.txid = x.txid
  )
  SELECT state, outcome,
         CASE WHEN outcome = 'measured' THEN kind END AS kind,
         CASE WHEN outcome = 'measured' THEN fee_tier END AS fee_tier,
         CASE WHEN outcome = 'measured' THEN wait_s END AS wait_s,
         CASE WHEN outcome = 'measured' THEN blocks_waited END AS blocks_waited,
         count(*)::int AS txs
    FROM t GROUP BY 1, 2, 3, 4, 5, 6`;

/** The same blocks' non-coinbase transactions from the chain alone: the sum must match it. */
export const DAY_TXS_SQL = `
  SELECT count(*)::int AS txs FROM tx WHERE block_height BETWEEN $1 AND $2 AND kind <> 'coinbase'`;

/**
 * What became of the watched arrivals first seen in `[$1, $2)`. A transaction gone at a tip our
 * index has not reached (`$3`) may be in that block, so it still counts as held. The slack on
 * `first_polled_at` only lets its index bound the read.
 */
export const DAY_ARRIVALS_SQL = `
  SELECT ${feeTierSql("m")} AS fee_tier, count(*)::int AS seen,
         count(*) FILTER (WHERE x.txid IS NULL AND m.gone_tip_height <= $3)::int AS left_unmined,
         count(*) FILTER (WHERE x.txid IS NULL
                            AND (m.gone_at IS NULL OR m.gone_tip_height > $3))::int AS still_held
    FROM mempool_tx m
    LEFT JOIN tx x ON x.txid = m.txid AND x.block_height IS NOT NULL
   WHERE m.first_polled_at >= $1::bigint - ${EDGE_SLACK_SEC}
     AND m.first_polled_at < $2::bigint + ${EDGE_SLACK_SEC}
     AND m.first_seen >= $1 AND m.first_seen < $2 AND m.censored_reason IS NULL
   GROUP BY 1`;

/** The first height past a day: a walk of the primary key from the day's own first block. */
export const NEXT_DAY_HEIGHT_SQL = `
  SELECT height FROM block WHERE height >= $1 AND received_at >= $2 ORDER BY height LIMIT 1`;

interface WaitRow {
  state: "covered" | MempoolUncoveredReason;
  outcome: "uncovered" | "unseen" | "censored" | "inconsistent" | "measured";
  kind: string | null;
  fee_tier: MempoolFeeTier | null;
  wait_s: number | null;
  blocks_waited: number | null;
  txs: number;
}

export interface MempoolWaitDay {
  firstHeight: number;
  lastHeight: number;
  final: boolean;
}

/**
 * The first height of a day: one past the day before's last, or, for the first recorded day, the
 * first block stamped in it. A block without a stamp belongs with the one below it, so it never
 * starts a day.
 */
async function firstHeightOf(client: PoolClient, dayStart: number, tip: number): Promise<number> {
  const before = await client.query<{ last_height: number }>(
    "SELECT last_height FROM mempool_wait_day WHERE day = $1::date",
    [utcDayFromSeconds(dayStart - DAY_SECONDS)],
  );
  if (before.rows[0] !== undefined) return before.rows[0].last_height + 1;
  const anchor = await client.query<{ h: number | null }>(
    "SELECT min(height) AS h FROM mempool_tip_seen WHERE seen_at >= $1",
    [dayStart],
  );
  const h = anchor.rows[0]?.h ?? tip;
  const first = await client.query<{ h: number | null }>(
    `SELECT min(height) AS h FROM block
      WHERE height BETWEEN $1::int - ${FIRST_DAY_SPAN} AND $1::int + ${FIRST_DAY_SPAN}
        AND received_at >= $2`,
    [h, dayStart],
  );
  return first.rows[0]?.h ?? tip + 1;
}

/**
 * (Re)compute one UTC day in one transaction: the chain, the recorder's tables and the day before
 * are read from one snapshot, and the day's rows are replaced together. Throws, leaving the stored
 * day as it was, if the parts do not add up to the chain's own count.
 */
export async function computeMempoolWaitDay(
  pool: Pool,
  dayStart: number,
  nowSec: number,
): Promise<MempoolWaitDay> {
  const dayEnd = dayStart + DAY_SECONDS;
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL statement_timeout = '120s'");
    const tipRow = await client.query<{ tip: number | null }>(
      "SELECT max(height) AS tip FROM block",
    );
    const tip = tipRow.rows[0]?.tip ?? -1;
    const first = await firstHeightOf(client, dayStart, tip);
    const next = await client.query<{ height: number }>(NEXT_DAY_HEIGHT_SQL, [first, dayEnd]);
    const over = next.rows[0];
    const last = Math.max(first - 1, over === undefined ? tip : over.height - 1);

    const range = [first, last, dayStart, dayEnd];
    const states = await client.query<{ state: WaitRow["state"]; n: number }>(
      BLOCK_STATES_SQL,
      range,
    );
    const waits = await client.query<WaitRow>(DAY_WAITS_SQL, range);
    const txs = (await client.query<{ txs: number }>(DAY_TXS_SQL, [first, last])).rows[0]!.txs;
    const arrivals = await client.query<{
      fee_tier: string;
      seen: number;
      left_unmined: number;
      still_held: number;
    }>(DAY_ARRIVALS_SQL, [dayStart, dayEnd, tip]);

    const sum = (of: (r: WaitRow) => boolean) =>
      waits.rows.reduce((n, r) => (of(r) ? n + r.txs : n), 0);
    const counted = sum(() => true);
    const blocks = states.rows.reduce((n, r) => n + r.n, 0);
    if (counted !== txs || blocks !== last - first + 1) {
      throw new Error(
        `${counted} transactions and ${blocks} blocks classified of ${txs} and ${last - first + 1}`,
      );
    }
    const result = {
      firstHeight: first,
      lastHeight: last,
      final: over !== undefined && tip - last >= REORG_DEPTH,
    };
    await writeDay(client, utcDayFromSeconds(dayStart), {
      ...result,
      blocks,
      txs,
      blocksBy: (state) => states.rows.find((r) => r.state === state)?.n ?? 0,
      txsBy: (state) => sum((r) => r.state === state),
      outcome: (o) => sum((r) => r.outcome === o),
      cells: waits.rows.filter((r) => r.outcome === "measured"),
      arrivals: arrivals.rows,
      nowSec,
    });
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

interface DayWrite extends MempoolWaitDay {
  blocks: number;
  txs: number;
  blocksBy: (state: WaitRow["state"]) => number;
  txsBy: (state: WaitRow["state"]) => number;
  outcome: (o: WaitRow["outcome"]) => number;
  cells: WaitRow[];
  arrivals: { fee_tier: string; seen: number; left_unmined: number; still_held: number }[];
  nowSec: number;
}

/** The `blocks_*` and `txs_*` column suffix of each reason. */
export const REASON_COLUMN: Record<MempoolUncoveredReason, string> = {
  tipNotSeen: "tip_not_seen",
  notWatching: "not_watching",
  lateIndexing: "late_indexing",
  noStamp: "no_stamp",
};

async function writeDay(client: PoolClient, day: string, w: DayWrite): Promise<void> {
  for (const table of ["mempool_wait_daily", "mempool_arrival_daily", "mempool_wait_day"]) {
    await client.query(`DELETE FROM ${table} WHERE day = $1::date`, [day]);
  }
  if (w.cells.length > 0) {
    await client.query(
      `INSERT INTO mempool_wait_daily (day, kind, fee_tier, wait_s, blocks_waited, txs)
       SELECT $1::date, * FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::int[])`,
      [
        day,
        w.cells.map((c) => c.kind),
        w.cells.map((c) => c.fee_tier),
        w.cells.map((c) => c.wait_s),
        w.cells.map((c) => c.blocks_waited),
        w.cells.map((c) => c.txs),
      ],
    );
  }
  if (w.arrivals.length > 0) {
    await client.query(
      `INSERT INTO mempool_arrival_daily (day, fee_tier, seen, left_unmined, still_held)
       SELECT $1::date, * FROM unnest($2::text[], $3::int[], $4::int[], $5::int[])`,
      [
        day,
        w.arrivals.map((a) => a.fee_tier),
        w.arrivals.map((a) => a.seen),
        w.arrivals.map((a) => a.left_unmined),
        w.arrivals.map((a) => a.still_held),
      ],
    );
  }
  const columns: Record<string, number | boolean> = {
    first_height: w.firstHeight,
    last_height: w.lastHeight,
    blocks: w.blocks,
    blocks_covered: w.blocksBy("covered"),
    txs: w.txs,
    txs_covered: w.txsBy("covered"),
    measured: w.outcome("measured"),
    unseen: w.outcome("unseen"),
    censored: w.outcome("censored"),
    inconsistent: w.outcome("inconsistent"),
    definition_version: MEMPOOL_WAIT_DEFINITION,
    computed_at: w.nowSec,
    final: w.final,
  };
  for (const reason of MEMPOOL_UNCOVERED_REASONS) {
    columns[`blocks_${REASON_COLUMN[reason]}`] = w.blocksBy(reason);
    columns[`txs_${REASON_COLUMN[reason]}`] = w.txsBy(reason);
  }
  const names = Object.keys(columns);
  await client.query(
    `INSERT INTO mempool_wait_day (day, ${names.join(", ")})
     VALUES ($1::date, ${names.map((_, i) => `$${i + 2}`).join(", ")})`,
    [day, ...Object.values(columns)],
  );
}
