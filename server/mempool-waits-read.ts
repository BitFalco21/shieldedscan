import type { Pool, PoolClient } from "pg";
import {
  MEMPOOL_FEE_TIERS,
  MEMPOOL_UNCOVERED_REASONS,
  MEMPOOL_WAIT_DEFAULT_DAYS,
  MEMPOOL_WAIT_KINDS,
  MEMPOOL_WAIT_MIN_SAMPLE,
  MEMPOOL_WAIT_P99_MIN_SAMPLE,
  MEMPOOL_WAIT_THRESHOLDS,
  type MempoolArrivals,
  type MempoolFeeTier,
  type MempoolUncoveredReason,
  type MempoolWaitCoverage,
  type MempoolWaitGroup,
  type MempoolWaitKind,
  type MempoolWaitTail,
  type MempoolWaits,
} from "@/domain";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { REASON_COLUMN } from "./mempool-waits";
import { rollbackQuietly } from "./pg-pool";

/**
 * Any window of mempool waits from the stored day counts (`mempool-waits.ts`). Percentiles are
 * nearest-rank over the window's own transactions, the value `percentile_disc` gives, never
 * combined from the days'.
 */

/** What a window is read against: when recording began, and the newest day that is final. */
export interface MempoolWaitFrame {
  recordingSince: number | null;
  /** Midnight of the newest final day, or null before any. */
  newestFinalDay: number | null;
}

export async function loadMempoolWaitFrame(pool: Pool): Promise<MempoolWaitFrame> {
  const { rows } = await pool.query<{ since: string | null; newest: string | null }>(
    `SELECT (SELECT min(started_at)::text FROM mempool_watch_span WHERE polls > 0) AS since,
            (SELECT EXTRACT(EPOCH FROM max(day))::bigint::text FROM mempool_wait_day
              WHERE final) AS newest`,
  );
  const n = (v: string | null | undefined) => (v == null ? null : Number(v));
  return { recordingSince: n(rows[0]?.since), newestFinalDay: n(rows[0]?.newest) };
}

/** The last seven complete days: up to the newest final one, or to today before any is. */
export function defaultMempoolWindow(f: MempoolWaitFrame, nowSec: number) {
  const today = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  const to = f.newestFinalDay === null ? today : f.newestFinalDay + DAY_SECONDS;
  return { fromTs: to - MEMPOOL_WAIT_DEFAULT_DAYS * DAY_SECONDS, toTs: to };
}

export type WaitInterval = "day" | "month";

export interface MempoolWaitPoint {
  periodStart: number;
  overall: MempoolWaitGroup;
}

export interface MempoolWaitWindow {
  waits: MempoolWaits;
  tail: MempoolWaitTail;
  points: MempoolWaitPoint[];
}

/**
 * Every group of the window in one pass: the whole, each kind, each fee tier and each period,
 * their waits cumulated in order. `percentile_disc`'s own rank, `ceil(p × n)`, over the counts.
 */
export function mempoolWaitGroupsSql(interval: WaitInterval): string {
  const rank = (p: number) => `min(wait_s) FILTER (WHERE cum >= ceil(${p}::float8 * total))::int`;
  return `
  WITH d AS (
    SELECT date_trunc('${interval}', day)::date AS period, kind, fee_tier, wait_s, blocks_waited, txs
      FROM mempool_wait_daily WHERE day >= $1::date AND day < $2::date
  ), w AS (
    SELECT period, kind, fee_tier, wait_s, sum(txs) AS n,
           coalesce(sum(txs) FILTER (WHERE blocks_waited = 1), 0) AS next_block,
           coalesce(sum(txs) FILTER (WHERE blocks_waited <= 2), 0) AS within_two
      FROM d
     GROUP BY GROUPING SETS ((wait_s), (kind, wait_s), (fee_tier, wait_s), (period, wait_s))
  ), c AS (
    SELECT w.*, sum(n) OVER (PARTITION BY period, kind, fee_tier ORDER BY wait_s) AS cum,
           sum(n) OVER (PARTITION BY period, kind, fee_tier) AS total
      FROM w
  )
  SELECT EXTRACT(EPOCH FROM period)::bigint::text AS period, kind, fee_tier,
         max(total)::int AS txs, ${rank(0.1)} AS p10, ${rank(0.5)} AS p50, ${rank(0.9)} AS p90,
         ${rank(0.99)} AS p99, sum(next_block)::int AS next_block, sum(within_two)::int AS within_two
    FROM c GROUP BY period, kind, fee_tier ORDER BY period, kind, fee_tier`;
}

interface GroupRow {
  period: string | null;
  kind: MempoolWaitKind | null;
  fee_tier: MempoolFeeTier | null;
  txs: number;
  p10: number;
  p50: number;
  p90: number;
  p99: number;
  next_block: number;
  within_two: number;
}

function groupOf(r: GroupRow | undefined): MempoolWaitGroup {
  const n = r?.txs ?? 0;
  const enough = r !== undefined && n >= MEMPOOL_WAIT_MIN_SAMPLE;
  return {
    transactions: n,
    p10Seconds: enough ? r.p10 : null,
    medianSeconds: enough ? r.p50 : null,
    p90Seconds: enough ? r.p90 : null,
    p99Seconds: enough && n >= MEMPOOL_WAIT_P99_MIN_SAMPLE ? r.p99 : null,
    nextBlock: r?.next_block ?? 0,
    withinTwoBlocks: r?.within_two ?? 0,
  };
}

const TAIL_SQL = `
  SELECT max(wait_s)::int AS longest,
         ${MEMPOOL_WAIT_THRESHOLDS.map(
           (s) => `coalesce(sum(txs) FILTER (WHERE wait_s > ${s}), 0)::int AS over_${s}`,
         ).join(", ")}
    FROM mempool_wait_daily WHERE day >= $1::date AND day < $2::date AND txs > 0`;

const COVERAGE_SQL = `
  SELECT count(*)::int AS days, count(*) FILTER (WHERE final)::int AS final_days,
         ${[
           "blocks",
           "blocks_covered",
           "txs",
           "txs_covered",
           "measured",
           "unseen",
           "censored",
           "inconsistent",
           ...MEMPOOL_UNCOVERED_REASONS.flatMap((r) => [
             `blocks_${REASON_COLUMN[r]}`,
             `txs_${REASON_COLUMN[r]}`,
           ]),
         ]
           .map((c) => `coalesce(sum(${c}), 0)::int AS ${c}`)
           .join(", ")}
    FROM mempool_wait_day WHERE day >= $1::date AND day < $2::date`;

function coverageOf(r: Record<string, number>): MempoolWaitCoverage {
  const by = (prefix: "blocks" | "txs") =>
    Object.fromEntries(
      MEMPOOL_UNCOVERED_REASONS.map((k) => [k, r[`${prefix}_${REASON_COLUMN[k]}`]!]),
    ) as Record<MempoolUncoveredReason, number>;
  return {
    blocks: r.blocks!,
    blocksCovered: r.blocks_covered!,
    transactions: r.txs!,
    transactionsCovered: r.txs_covered!,
    uncoveredBlocks: by("blocks"),
    uncoveredTransactions: by("txs"),
    measured: r.measured!,
    unseen: r.unseen!,
    censored: r.censored!,
    inconsistent: r.inconsistent!,
  };
}

/** The window `[fromTs, toTs)` of whole UTC days, read from one snapshot. */
export async function loadMempoolWaits(
  pool: Pool,
  w: { fromTs: number; toTs: number; interval: WaitInterval },
  recordingSince: number | null,
  nowSec: number,
): Promise<MempoolWaitWindow> {
  const days = [utcDayFromSeconds(w.fromTs), utcDayFromSeconds(w.toTs)];
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const out = await readWindow(client, w.interval, days);
    await client.query("COMMIT");
    const { groups, cov, arrivals, tail } = out;
    const today = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
    const lo =
      recordingSince === null
        ? w.toTs
        : Math.max(w.fromTs, Math.floor(recordingSince / DAY_SECONDS) * DAY_SECONDS);
    const hi = Math.min(w.toTs, today + DAY_SECONDS);
    const find = (kind: string | null, tier: string | null) =>
      groupOf(groups.find((g) => g.period === null && g.kind === kind && g.fee_tier === tier));
    const arrivalsOf = (tier: MempoolFeeTier): MempoolArrivals =>
      arrivals.find((a) => a.tier === tier) ?? { seen: 0, leftUnmined: 0, stillHeld: 0 };
    const byTier = <T>(of: (t: MempoolFeeTier) => T) =>
      Object.fromEntries(MEMPOOL_FEE_TIERS.map((t) => [t, of(t)])) as Record<MempoolFeeTier, T>;
    return {
      waits: {
        from: days[0]!,
        to: days[1]!,
        recordingSince,
        daysExpected: Math.max(0, Math.round((hi - lo) / DAY_SECONDS)),
        daysComputed: cov.days!,
        daysFinal: cov.final_days!,
        coverage: cov.days === 0 ? null : coverageOf(cov),
        overall: find(null, null),
        byFeeTier: byTier((t) => find(null, t)),
        byKind: Object.fromEntries(MEMPOOL_WAIT_KINDS.map((k) => [k, find(k, null)])) as Record<
          MempoolWaitKind,
          MempoolWaitGroup
        >,
        arrivals: arrivals.reduce(
          (s, a) => ({
            seen: s.seen + a.seen,
            leftUnmined: s.leftUnmined + a.leftUnmined,
            stillHeld: s.stillHeld + a.stillHeld,
          }),
          { seen: 0, leftUnmined: 0, stillHeld: 0 },
        ),
        arrivalsByFeeTier: byTier((t) => {
          const { seen, leftUnmined, stillHeld } = arrivalsOf(t);
          return { seen, leftUnmined, stillHeld };
        }),
      },
      tail,
      points: groups
        .filter((g) => g.period !== null)
        .map((g) => ({ periodStart: Number(g.period), overall: groupOf(g) })),
    };
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

async function readWindow(client: PoolClient, interval: WaitInterval, days: string[]) {
  const groups = await client.query<GroupRow>(mempoolWaitGroupsSql(interval), days);
  const cov = await client.query<Record<string, number>>(COVERAGE_SQL, days);
  const arrivals = await client.query<MempoolArrivals & { tier: MempoolFeeTier }>(
    `SELECT fee_tier AS tier, sum(seen)::int AS seen, sum(left_unmined)::int AS "leftUnmined",
            sum(still_held)::int AS "stillHeld"
       FROM mempool_arrival_daily WHERE day >= $1::date AND day < $2::date GROUP BY fee_tier`,
    days,
  );
  const slow = await client.query<Record<string, number | null>>(TAIL_SQL, days);
  const t = slow.rows[0]!;
  const tail: MempoolWaitTail = {
    over: MEMPOOL_WAIT_THRESHOLDS.map((s) => t[`over_${s}`] ?? 0),
    longestSeconds: t.longest ?? null,
  };
  return { groups: groups.rows, cov: cov.rows[0]!, arrivals: arrivals.rows, tail };
}
