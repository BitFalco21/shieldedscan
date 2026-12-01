import type { Pool, PoolClient } from "pg";
import { rollbackQuietly } from "./pg-pool";
import { DAY_SECONDS } from "@/domain/time";
import { NU7_HEIGHT } from "@/domain/halving";
import { MARKER_SET, markerParams, shieldedPoolSql } from "./shielded-pool-markers";

/**
 * Who mined each UTC day, by payout address: `mining_day` and `mining_day_payout`, kept by
 * `PoolUsageTracker` beside the pool-usage and boundary counts, and read by
 * `/v1/analytics/miners`.
 *
 * A day is one indexed range read of `block` (about 1,150 rows on `block_timestamp_idx`), so the
 * whole chain is a few thousand small paced units, and a window of any length is a sum over tens
 * of thousands of stored rows instead of a grouping over all of `block`.
 *
 * Every figure is a column the follower writes from `parseBlock` (the miner repair filled the
 * oldest blocks with the same function); nothing here re-derives a miner, and two payout
 * addresses are never merged, so any share is a lower bound for an operator behind several
 * addresses. Address labels are not stored (readers group by the registry). A shielded coinbase
 * has no address, so the pool its reviewed marker names is stored beside the payout rows
 * (`mining_day_shielded_pool`), a subset of the day's shielded row, never instead of it.
 */

/** A day computed while some of its blocks had no recorded miner is recomputed at most hourly. */
const UNRECORDED_RECHECK_SECONDS = 3_600;

const DAY_OF = "(to_timestamp($1) AT TIME ZONE 'UTC')::date";

/**
 * What the miner took from a block's coinbase, `b` the block and `c` its coinbase transaction
 * (joined only for a shielded coinbase). A transparent miner's take is the stored
 * `miner_reward_zat`. A shielded coinbase (ZIP 213) hides its payee, not its amount: every
 * transparent output of it is a funding stream (`fundingStreamsOf`), so the miner took what the
 * coinbase paid into the pools, its pool value balances in domain sign (`minerRewardZat` gives the
 * same figure). NULL when the coinbase is not indexed: never zero in place of unknown.
 */
export const MINER_REWARD_SQL = `
  COALESCE(b.miner_reward_zat,
           CASE WHEN b.miner_kind = 'shielded' AND c.txid IS NOT NULL
                THEN COALESCE(c.sapling_value_balance_zat, 0) + COALESCE(c.orchard_value_balance_zat, 0)
                     + COALESCE(c.ironwood_value_balance_zat, 0) END)`;

/**
 * Bumped when a day's rows would be computed differently: a day stamped with an older revision is
 * recomputed, newest first, so a rule change reaches history by itself. 2: a shielded coinbase's
 * reward is stated (it was NULL). 3: a shielded coinbase is filed under the pool its reviewed
 * marker names (`mining_day_shielded_pool`). A change to the markers alone needs no bump: each day
 * also carries the registry it was computed under (`MARKER_SET`).
 */
export const MINING_DAY_REVISION = 3;

/**
 * One day's rows, `$1`/`$2` its half-open unix-second edges and `$3`–`$6` the marker registry
 * (`markerParams`): the payout rows and the shielded coinbases each reviewed marker names, from one
 * read of the day's blocks in one statement, so the two tables cannot disagree about a block.
 *
 * `fee_zat` is what the miner was paid in fees: the block's whole fee total before NU7, and from it
 * the total less the `floor(6 × fees / 10)` ZIP 235 removes into the NSM balance (`minerFeeShareZat`,
 * on the block total exactly as consensus rounds it). Mainnet's height: the trackers run there only.
 */
export const MINING_DAY_ROWS_SQL = `
  WITH blk AS (
    SELECT b.height, b.miner_kind, COALESCE(b.miner_address, '') AS address,
           ${MINER_REWARD_SQL} AS reward,
           CASE WHEN b.height >= ${NU7_HEIGHT} THEN b.total_fee_zat - (b.total_fee_zat * 6) / 10
                ELSE b.total_fee_zat END AS fee,
           ${shieldedPoolSql({ kind: "b.miner_kind", tag: "b.coinbase_tag", height: "b.height" }, 3)}
             AS mining_pool
      FROM block b
      -- The CASE keeps a non-shielded block from probing tx at all: as a plain join filter the
      -- planner probes tx_block_idx for every block of the day and discards the rows afterwards.
      LEFT JOIN tx c
        ON c.block_height = CASE WHEN b.miner_kind = 'shielded' THEN b.height END AND c.is_coinbase
     WHERE b.timestamp >= $1::bigint AND b.timestamp < $2::bigint AND b.miner_kind IS NOT NULL
  ), payout AS (
    INSERT INTO mining_day_payout (day, kind, address, blocks, reward_zat, fee_zat, fee_blocks,
                                   first_height, last_height)
    SELECT ${DAY_OF}, miner_kind, address, count(*)::int,
           CASE WHEN count(reward) = count(*) THEN sum(reward) END, COALESCE(sum(fee), 0),
           count(fee)::int, min(height), max(height)
      FROM blk GROUP BY miner_kind, address
  )
  INSERT INTO mining_day_shielded_pool (day, mining_pool, blocks, reward_zat, fee_zat, fee_blocks,
                                        first_height, last_height)
  SELECT ${DAY_OF}, mining_pool, count(*)::int,
         CASE WHEN count(reward) = count(*) THEN sum(reward) END, COALESCE(sum(fee), 0),
         count(fee)::int, min(height), max(height)
    FROM blk WHERE mining_pool IS NOT NULL GROUP BY mining_pool`;

/** The day's header, `$3` the computation time, `$4` the marker registry's fingerprint. */
export const MINING_DAY_SQL = `
  INSERT INTO mining_day (day, blocks, unrecorded_blocks, first_height, last_height, computed_at,
                          revision, revision_at, marker_set)
  SELECT ${DAY_OF}, count(*)::int, count(*) FILTER (WHERE miner_kind IS NULL)::int,
         min(height), max(height), $3::bigint, ${MINING_DAY_REVISION}, $3::bigint, $4::text
    FROM block WHERE timestamp >= $1::bigint AND timestamp < $2::bigint
  ON CONFLICT (day) DO UPDATE SET
    blocks = EXCLUDED.blocks, unrecorded_blocks = EXCLUDED.unrecorded_blocks,
    first_height = EXCLUDED.first_height, last_height = EXCLUDED.last_height,
    computed_at = EXCLUDED.computed_at, revision = EXCLUDED.revision,
    revision_at = EXCLUDED.revision_at, marker_set = EXCLUDED.marker_set
  RETURNING blocks, unrecorded_blocks`;

/**
 * (Re)compute one UTC day (its midnight in unix seconds) in one transaction. The day's payout rows
 * are replaced rather than upserted, because a recompute can remove a row: a block that was
 * unrecorded, or reorged away, takes its address with it.
 */
export async function computeMiningDay(
  pool: Pool,
  dayStart: number,
  nowSec: number,
): Promise<{ blocks: number; unrecorded: number }> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const day = await writeMiningDay(client, dayStart, nowSec);
    await client.query("COMMIT");
    return day;
  } catch (error) {
    await rollbackQuietly(client);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * One day's rows, written inside the caller's open transaction: `computeMiningDay`'s body, and
 * the block-miner repair's, which recomputes the day of the row it corrected in the same
 * transaction so a dry run can show the day's rows after and roll both back.
 */
export async function writeMiningDay(
  client: Pick<PoolClient, "query">,
  dayStart: number,
  nowSec: number,
): Promise<{ blocks: number; unrecorded: number }> {
  await client.query(`DELETE FROM mining_day_payout WHERE day = ${DAY_OF}`, [dayStart]);
  await client.query(`DELETE FROM mining_day_shielded_pool WHERE day = ${DAY_OF}`, [dayStart]);
  await client.query(MINING_DAY_ROWS_SQL, [dayStart, dayStart + DAY_SECONDS, ...markerParams()]);
  const { rows } = await client.query<{ blocks: number; unrecorded_blocks: number }>(
    MINING_DAY_SQL,
    [dayStart, dayStart + DAY_SECONDS, nowSec, MARKER_SET],
  );
  return { blocks: rows[0]!.blocks, unrecorded: rows[0]!.unrecorded_blocks };
}

/**
 * The UTC days to (re)compute, `first`..`last` being the chain's day extent: every day never
 * computed, every day computed while some of its blocks had no recorded miner (at most hourly,
 * while the miner repair fills them), and the newest three, which late and reorged blocks can
 * still change.
 */
export async function miningDaysToCompute(
  pool: Pool,
  first: number,
  last: number,
  nowSec: number,
): Promise<number[]> {
  const { rows } = await pool.query<{
    day: string;
    unrecorded: number;
    computed_at: string;
    bounded: boolean;
    current: boolean;
  }>(
    `SELECT EXTRACT(EPOCH FROM day)::bigint::text AS day, unrecorded_blocks AS unrecorded,
            computed_at::text AS computed_at, (blocks = 0 OR first_height IS NOT NULL) AS bounded,
            (revision IS NOT DISTINCT FROM ${MINING_DAY_REVISION}
             AND revision_at IS NOT DISTINCT FROM computed_at
             AND marker_set IS NOT DISTINCT FROM $1) AS current
       FROM mining_day`,
    [MARKER_SET],
  );
  // A row computed before the height bounds existed is not settled either: `windowHeightRange`
  // reads them, and recomputing is one cheap unit.
  const settled = new Set(
    rows
      .filter(
        (r) =>
          r.bounded &&
          // Computed under an older rule, or rewritten since by an image that does not know this
          // one: such an upsert moves computed_at and leaves revision_at behind.
          r.current &&
          (r.unrecorded === 0 || Number(r.computed_at) > nowSec - UNRECORDED_RECHECK_SECONDS),
      )
      .map((r) => Number(r.day)),
  );
  const recent = last - 2 * DAY_SECONDS;
  const days: number[] = [];
  for (let d = first; d <= last; d += DAY_SECONDS) {
    if (d >= recent || !settled.has(d)) days.push(d);
  }
  return days;
}

// ------------------------------------------------------------------------------ a window

export interface MinerWindowRow {
  /** Competition rank by blocks: tied addresses share a rank. */
  rank: number;
  address: string;
  blocks: number;
  /** Null unless every block carries the miner's own reward. */
  rewardZat: number | null;
  /** Null unless every block's fee total is known. */
  feeZat: number | null;
  firstHeight: number;
  lastHeight: number;
  /** The tag of the address's newest block in the window, as the miner wrote it. */
  newestCoinbaseTag: string | null;
}

export interface MinerWindow {
  /** Days in the window the tracker has computed (a computed day with no blocks counts). */
  daysComputed: number;
  /** Every block in the computed days, each kind and the unrecorded included. */
  blocks: number;
  unrecordedBlocks: number;
  fromHeight: number | null;
  toHeight: number | null;
  transparent: { blocks: number; addresses: number };
  shieldedBlocks: number;
  /** The miner's output names no address — a bare public key, which some miners used until 2018. */
  noAddressBlocks: number;
  /** The largest addresses, at least ten when that many exist (for the concentration figures). */
  top: MinerWindowRow[];
  /** Total blocks of the ten largest addresses, and of the largest one and three. */
  topBlocks: { top1: number; top3: number; top10: number };
  /**
   * The chain's first UTC day (midnight), null with no blocks, so a caller can compare the days a
   * window should hold with `daysComputed`: the tracker fills the oldest days first, and a window
   * it has not reached yet is empty, not quiet.
   */
  chainFirstDay: number | null;
}

const WINDOW_EDGES =
  "day >= (to_timestamp($1) AT TIME ZONE 'UTC')::date AND day < (to_timestamp($2) AT TIME ZONE 'UTC')::date";

/**
 * A window of whole UTC days, `fromTs` inclusive and `toTs` exclusive (unix seconds at midnight).
 * The top `limit` addresses are ranked in SQL, and the concentration sums ride beside them, so a
 * short list still states the top-ten share.
 */
export async function loadMinerWindow(
  pool: Pool,
  fromTs: number,
  toTs: number,
  limit: number,
): Promise<MinerWindow> {
  const want = Math.max(limit, 10);
  const [kinds, top, header] = await Promise.all([
    pool.query<{ kind: string; blocks: string; lo: number; hi: number }>(
      `SELECT kind, sum(blocks)::bigint::text AS blocks, min(first_height) AS lo,
              max(last_height) AS hi
         FROM mining_day_payout WHERE ${WINDOW_EDGES} GROUP BY kind`,
      [fromTs, toTs],
    ),
    pool.query<{
      address: string;
      blocks: string;
      rank: number;
      /** How many addresses the window holds — the groups, counted before the LIMIT. */
      addresses: number;
      reward: string | null;
      fees: string;
      fee_blocks: string;
      lo: number;
      hi: number;
    }>(
      `SELECT address, sum(blocks)::bigint::text AS blocks,
              rank() OVER (ORDER BY sum(blocks) DESC)::int AS rank,
              count(*) OVER ()::int AS addresses,
              CASE WHEN count(reward_zat) = count(*) THEN sum(reward_zat) END::text AS reward,
              sum(fee_zat)::text AS fees, sum(fee_blocks)::text AS fee_blocks,
              min(first_height) AS lo, max(last_height) AS hi
         FROM mining_day_payout WHERE ${WINDOW_EDGES} AND kind = 'transparent'
        GROUP BY address ORDER BY sum(blocks) DESC, address LIMIT $3`,
      [fromTs, toTs, want],
    ),
    pool.query<{ days: number; blocks: string; unrecorded: string; first: string | null }>(
      `SELECT count(*)::int AS days, COALESCE(sum(blocks), 0)::text AS blocks,
              COALESCE(sum(unrecorded_blocks), 0)::text AS unrecorded,
              (SELECT ((min(timestamp) / 86400) * 86400)::text FROM block) AS first
         FROM mining_day WHERE ${WINDOW_EDGES}`,
      [fromTs, toTs],
    ),
  ]);
  const kind = (k: string) => kinds.rows.find((r) => r.kind === k);
  const blocksOf = (k: string) => Number(kind(k)?.blocks ?? 0);
  const rows = top.rows.map((r) => ({ ...r, blocks: Number(r.blocks) }));
  const sumTop = (n: number) => rows.slice(0, n).reduce((s, r) => s + r.blocks, 0);
  const tags = new Map<number, string | null>();
  const listed = rows.slice(0, limit);
  if (listed.length > 0) {
    const found = await pool.query<{ height: number; coinbase_tag: string | null }>(
      "SELECT height, coinbase_tag FROM block WHERE height = ANY($1::int[])",
      [listed.map((r) => r.hi)],
    );
    for (const f of found.rows) tags.set(f.height, f.coinbase_tag);
  }
  const edges = kinds.rows.flatMap((r) => [r.lo, r.hi]);
  const h = header.rows[0];
  return {
    daysComputed: h?.days ?? 0,
    blocks: Number(h?.blocks ?? 0),
    unrecordedBlocks: Number(h?.unrecorded ?? 0),
    fromHeight: edges.length === 0 ? null : Math.min(...edges),
    toHeight: edges.length === 0 ? null : Math.max(...edges),
    transparent: {
      blocks: blocksOf("transparent"),
      addresses: top.rows[0]?.addresses ?? 0,
    },
    shieldedBlocks: blocksOf("shielded"),
    noAddressBlocks: blocksOf("unknown"),
    top: listed.map((r) => ({
      rank: r.rank,
      address: r.address,
      blocks: r.blocks,
      rewardZat: r.reward === null ? null : Number(r.reward),
      feeZat: Number(r.fee_blocks) === r.blocks ? Number(r.fees) : null,
      firstHeight: r.lo,
      lastHeight: r.hi,
      newestCoinbaseTag: tags.get(r.hi) ?? null,
    })),
    topBlocks: { top1: sumTop(1), top3: sumTop(3), top10: sumTop(10) },
    chainFirstDay: h?.first == null ? null : Number(h.first),
  };
}
