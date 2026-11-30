import type { Pool } from "pg";
import {
  MINERS_HISTORY_FROM_DAY,
  MINING_POOL_LABELS,
  NO_ADDRESS_GROUP,
  SHIELDED_GROUP,
  UNATTRIBUTED_GROUP,
  minersWindowDays,
  utcDayOf,
  type MinerAddressRow,
  type MinerSeries,
  type MinerTotals,
  type MinersOverview,
  type MinersWindowKey,
  type MiningPoolBlock,
  type MinerUsdParts,
} from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { MINER_REWARD_SQL } from "./mining-daily";
import { markerParams, shieldedPoolSql } from "./shielded-pool-markers";
import "./pg-types";

/**
 * The `/miners` page's reads, from the daily rollups (`mining_day_payout`,
 * `mining_day_shielded_pool`, `mining_day`) and the daily close (`zec_price_daily`) only; one pool's
 * recent blocks read `block` by primary-key ranges found in the rollup. Every bound is a whole UTC day as `YYYY-MM-DD`; the payout table's
 * primary key leads with `day`, so a window is a key range.
 *
 * USD is priced in SQL per (address, day) at that day's stored close, for closed days only.
 * Today's reward is returned unpriced, decided by date: the price feed stores today's unfinished
 * bar too, and that is not a close. The registry goes in as array parameters; no SQL is built
 * from it.
 */

/** The registry the API groups by: every reviewed payout address and its pool, sorted. */
export function miningRegistry(): { addresses: string[]; pools: string[] } {
  const addresses = Object.keys(MINING_POOL_LABELS).sort();
  return { addresses, pools: addresses.map((a) => MINING_POOL_LABELS[a]!.miningPool) };
}

/** The day after `day`, `YYYY-MM-DD`. */
const nextDay = (day: string) => utcDayOf(Date.parse(`${day}T00:00:00Z`) / 1000 + DAY_SECONDS);

const n = (v: string | number | null) => (v === null ? null : Number(v));

interface AddressAgg {
  address: string;
  blocks: number;
  reward: string | null;
  fees: string | null;
  lo: number;
  hi: number;
  closed_usd: number;
  unpriced: string;
  today: string;
}

/** A group of `m` rows (payout or shielded-pool rows) summed, with the USD parts; `$3` is today. */
const AGGREGATE = `
         sum(m.blocks)::int AS blocks,
         CASE WHEN count(m.reward_zat) = count(*) THEN sum(m.reward_zat) END::text AS reward,
         CASE WHEN sum(m.fee_blocks) = sum(m.blocks) THEN sum(m.fee_zat) END::text AS fees,
         min(m.first_height) AS lo, max(m.last_height) AS hi,
         COALESCE(sum(m.reward_zat * p.usd / 1e8)
                    FILTER (WHERE m.day < $3::date AND p.usd IS NOT NULL), 0)::float8 AS closed_usd,
         COALESCE(sum(m.reward_zat) FILTER (WHERE m.day < $3::date AND p.usd IS NULL), 0)::text
           AS unpriced,
         COALESCE(sum(m.reward_zat) FILTER (WHERE m.day >= $3::date), 0)::text AS today`;

/**
 * Per payout address of kind `$4` over `[from, to]`, with the USD parts; `today` is the unfinished
 * day.
 */
export const MINERS_ADDRESS_SQL = `
  SELECT m.address, ${AGGREGATE}
    FROM mining_day_payout m
    LEFT JOIN zec_price_daily p ON p.day = m.day
   WHERE m.day >= $1::date AND m.day < $2::date AND m.kind = $4
   GROUP BY m.address`;

/**
 * The window's shielded coinbases (`pool` NULL: every one, the kind's total) and the part each
 * reviewed pool's marker names, in one statement: one snapshot, so the named parts never exceed the
 * total a tracker commit between two reads could otherwise leave behind.
 */
export const MINERS_SHIELDED_SQL = `
  SELECT NULL::text AS pool, ${AGGREGATE}
    FROM mining_day_payout m
    LEFT JOIN zec_price_daily p ON p.day = m.day
   WHERE m.day >= $1::date AND m.day < $2::date AND m.kind = 'shielded'
   GROUP BY m.kind
  UNION ALL
  SELECT m.mining_pool, ${AGGREGATE}
    FROM mining_day_shielded_pool m
    LEFT JOIN zec_price_daily p ON p.day = m.day
   WHERE m.day >= $1::date AND m.day < $2::date
   GROUP BY m.mining_pool`;

const usdOf = (r: Pick<AddressAgg, "closed_usd" | "unpriced" | "today">): MinerUsdParts => ({
  closedUsd: r.closed_usd,
  unpricedZat: Number(r.unpriced),
  todayZat: Number(r.today),
});

function totalsOf(rows: readonly MinerAddressRow[]): MinerTotals {
  const known = <K extends "rewardZat" | "feeZat">(k: K) =>
    rows.some((r) => r[k] === null) ? null : rows.reduce((s, r) => s + r[k]!, 0);
  return {
    blocks: rows.reduce((s, r) => s + r.blocks, 0),
    addresses: rows.length,
    rewardZat: known("rewardZat"),
    feeZat: known("feeZat"),
    usd: {
      closedUsd: rows.reduce((s, r) => s + r.usd.closedUsd, 0),
      unpricedZat: rows.reduce((s, r) => s + r.usd.unpricedZat, 0),
      todayZat: rows.reduce((s, r) => s + r.usd.todayZat, 0),
    },
  };
}

/** The unattributed addresses listed under their row. */
const UNATTRIBUTED_LISTED = 10;

export async function loadMinersOverview(
  pool: Pool,
  window: MinersWindowKey,
  nowSec: number,
): Promise<MinersOverview> {
  const { fromDay, toDay } = minersWindowDays(window, nowSec);
  const end = nextDay(toDay);
  const registry = miningRegistry();
  const poolOf = new Map(registry.addresses.map((a, i) => [a, registry.pools[i]!]));
  const [addresses, shielded, kinds, header] = await Promise.all([
    pool.query<AddressAgg>(MINERS_ADDRESS_SQL, [fromDay, end, toDay, "transparent"]),
    pool.query<Omit<AddressAgg, "address"> & { pool: string | null }>(MINERS_SHIELDED_SQL, [
      fromDay,
      end,
      toDay,
    ]),
    pool.query<{ kind: string; blocks: number }>(
      `SELECT kind, sum(blocks)::int AS blocks FROM mining_day_payout
        WHERE day >= $1::date AND day < $2::date GROUP BY kind`,
      [fromDay, end],
    ),
    pool.query<{
      days: number;
      blocks: number;
      unrecorded: number;
      lo: number | null;
      hi: number | null;
      first: string | null;
    }>(
      `SELECT count(*)::int AS days, COALESCE(sum(blocks), 0)::int AS blocks,
              COALESCE(sum(unrecorded_blocks), 0)::int AS unrecorded,
              min(first_height) AS lo, max(last_height) AS hi,
              (SELECT to_char(min(day), 'YYYY-MM-DD') FROM mining_day) AS first
         FROM mining_day WHERE day >= $1::date AND day < $2::date`,
      [fromDay, end],
    ),
  ]);

  const rows: MinerAddressRow[] = addresses.rows.map((r) => ({
    address: r.address,
    miningPool: poolOf.get(r.address) ?? null,
    blocks: r.blocks,
    rewardZat: n(r.reward),
    feeZat: n(r.fees),
    firstHeight: r.lo,
    lastHeight: r.hi,
    usd: usdOf(r),
  }));
  const byBlocks = (a: MinerAddressRow, b: MinerAddressRow) =>
    b.blocks - a.blocks || (a.address < b.address ? -1 : 1);
  rows.sort(byBlocks);
  const labelled = rows.filter((r) => r.miningPool !== null);
  const unattributed = rows.filter((r) => r.miningPool === null);
  const top = (k: number) => rows.slice(0, k).reduce((s, r) => s + r.blocks, 0);
  const blocksOf = (k: string) => kinds.rows.find((r) => r.kind === k)?.blocks ?? 0;
  const shieldedTotal = shielded.rows.find((r) => r.pool === null);
  const h = header.rows[0]!;
  const start = h.first !== null && h.first > fromDay ? h.first : fromDay;
  const daysExpected =
    Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) +
    1;

  return {
    window,
    // ALL has no lower bound of its own: it starts where the mining days do.
    fromDay: start,
    toDay,
    fromHeight: h.lo,
    toHeight: h.hi,
    daysComputed: h.days,
    daysExpected: Math.max(daysExpected, 0),
    blocks: h.blocks,
    unrecordedBlocks: h.unrecorded,
    // From the same statement as the named parts, so they never exceed it.
    shieldedBlocks: shieldedTotal?.blocks ?? 0,
    shielded:
      shieldedTotal === undefined
        ? { rewardZat: 0, feeZat: 0, usd: { closedUsd: 0, unpricedZat: 0, todayZat: 0 } }
        : {
            rewardZat: n(shieldedTotal.reward),
            feeZat: n(shieldedTotal.fees),
            usd: usdOf(shieldedTotal),
          },
    shieldedPools: shielded.rows
      .filter((r) => r.pool !== null)
      .map((r) => ({
        miningPool: r.pool!,
        blocks: r.blocks,
        rewardZat: n(r.reward),
        feeZat: n(r.fees),
        firstHeight: r.lo,
        lastHeight: r.hi,
        usd: usdOf(r),
      }))
      .sort((a, b) => b.blocks - a.blocks || (a.miningPool < b.miningPool ? -1 : 1)),
    noAddressBlocks: blocksOf("unknown"),
    transparent: totalsOf(rows),
    unattributed: {
      ...totalsOf(unattributed),
      largest: unattributed.slice(0, UNATTRIBUTED_LISTED),
    },
    labelled,
    topBlocks: { top1: top(1), top3: top(3), top10: top(10) },
    registry: registry.addresses,
  };
}

/**
 * Blocks, reward and fees per period × group (pool id, unattributed, shielded, no address); a
 * pool's group holds the shielded coinbases its marker names, and `shielded` the rest. Month:
 * every month from `MINERS_HISTORY_FROM_DAY`; day: the trailing 365 days within it. Each period's
 * total comes from `mining_day`, so a share's denominator counts unrecorded blocks too.
 */
export async function loadMinerSeries(
  pool: Pool,
  interval: "month" | "day",
  nowSec: number,
): Promise<MinerSeries> {
  const toDay = utcDayOf(Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS);
  // With no history floor, months start at the first mining day, never at an epoch placeholder.
  const first = (
    await pool.query<{ first: string | null }>(
      "SELECT to_char(min(day), 'YYYY-MM-DD') AS first FROM mining_day",
    )
  ).rows[0]?.first;
  const lowest = MINERS_HISTORY_FROM_DAY ?? first ?? toDay;
  const floor = first != null && first > lowest ? first : lowest;
  const yearAgo = utcDayOf(Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS - 364 * DAY_SECONDS);
  const fromDay = interval === "month" ? floor : yearAgo > floor ? yearAgo : floor;
  const end = nextDay(toDay);
  const unit = interval === "month" ? "month" : "day";
  const registry = miningRegistry();
  const [points, periods] = await Promise.all([
    pool.query<{
      period: string;
      grp: string;
      blocks: number;
      reward: string | null;
      fees: string | null;
      s_blocks: number;
      s_reward: string | null;
      s_fees: string | null;
    }>(
      // A named shielded coinbase moves from the shielded group into its pool's: added to the pool
      // (`named`) and taken off the group by a negated row. Sums of the signed rows stay exact; a
      // group's reward is known only when every row it nets is, its fees only when every block's is.
      `WITH r AS (
         SELECT m.day, CASE WHEN m.kind = 'shielded' THEN '${SHIELDED_GROUP}'
                            WHEN m.kind = 'unknown' THEN '${NO_ADDRESS_GROUP}'
                            ELSE COALESCE(g.pool, '${UNATTRIBUTED_GROUP}') END AS grp,
                m.blocks, m.reward_zat, m.fee_zat, m.fee_blocks, false AS named
           FROM mining_day_payout m
           LEFT JOIN unnest($3::text[], $4::text[]) AS g(address, pool)
             ON m.kind = 'transparent' AND g.address = m.address
          WHERE m.day >= $1::date AND m.day < $2::date
         UNION ALL
         SELECT s.day, s.mining_pool, s.blocks, s.reward_zat, s.fee_zat, s.fee_blocks, true
           FROM mining_day_shielded_pool s WHERE s.day >= $1::date AND s.day < $2::date
         UNION ALL
         SELECT s.day, '${SHIELDED_GROUP}', -s.blocks, -s.reward_zat, -s.fee_zat, -s.fee_blocks, false
           FROM mining_day_shielded_pool s WHERE s.day >= $1::date AND s.day < $2::date
       )
       SELECT to_char(date_trunc('${unit}', day), 'YYYY-MM-DD') AS period, grp,
              sum(blocks)::int AS blocks,
              CASE WHEN count(reward_zat) = count(*) THEN sum(reward_zat) END::text AS reward,
              CASE WHEN sum(fee_blocks) = sum(blocks) THEN sum(fee_zat) END::text AS fees,
              COALESCE(sum(blocks) FILTER (WHERE named), 0)::int AS s_blocks,
              CASE WHEN count(reward_zat) FILTER (WHERE named) = count(*) FILTER (WHERE named)
                   THEN COALESCE(sum(reward_zat) FILTER (WHERE named), 0) END::text AS s_reward,
              CASE WHEN COALESCE(sum(fee_blocks) FILTER (WHERE named), 0)
                        = COALESCE(sum(blocks) FILTER (WHERE named), 0)
                   THEN COALESCE(sum(fee_zat) FILTER (WHERE named), 0) END::text AS s_fees
         FROM r
        GROUP BY 1, 2 HAVING sum(blocks) > 0 ORDER BY 1, 2`,
      [fromDay, end, registry.addresses, registry.pools],
    ),
    pool.query<{ period: string; blocks: number; lo: number | null; hi: number | null }>(
      `SELECT to_char(date_trunc('${unit}', day), 'YYYY-MM-DD') AS period,
              sum(blocks)::int AS blocks, min(first_height) AS lo, max(last_height) AS hi
         FROM mining_day WHERE day >= $1::date AND day < $2::date GROUP BY 1 ORDER BY 1`,
      [fromDay, end],
    ),
  ]);
  const running = interval === "month" ? `${toDay.slice(0, 7)}-01` : toDay;
  return {
    interval,
    fromDay,
    toDay,
    periods: periods.rows.map((p) => ({
      period: p.period,
      blocks: p.blocks,
      firstHeight: p.lo,
      lastHeight: p.hi,
      partial: p.period === running,
    })),
    points: points.rows.map((p) => ({
      period: p.period,
      group: p.grp,
      blocks: p.blocks,
      rewardZat: n(p.reward),
      feeZat: n(p.fees),
      ...(p.s_blocks > 0
        ? {
            shieldedBlocks: p.s_blocks,
            shieldedRewardZat: n(p.s_reward),
            shieldedFeeZat: n(p.s_fees),
          }
        : {}),
    })),
  };
}

/** Blocks the pool-blocks read lists by default, and at most. */
export const POOL_BLOCKS = 20;
/** The payout days it walks at most to find them. */
const POOL_BLOCK_DAYS = 31;

/**
 * A pool's newest blocks, below `beforeHeight` when given (a keyset page: heights are unique). The
 * rollup names the newest days its addresses were paid and each day's height span; `block` is then
 * read by those primary-key ranges only, never scanned. A day whose span reaches `beforeHeight` is
 * read but not counted toward the page, since the rollup cannot say how many of its blocks lie
 * below the cut. Nothing before `MINERS_HISTORY_FROM_DAY` is read, so paging ends there.
 */
export async function loadMiningPoolBlocks(
  pool: Pool,
  addresses: readonly string[],
  page: { beforeHeight?: number; limit?: number } = {},
  miningPool: string | null = null,
): Promise<MiningPoolBlock[]> {
  const floor = MINERS_HISTORY_FROM_DAY ?? "1970-01-01";
  const limit = Math.min(Math.max(1, page.limit ?? POOL_BLOCKS), POOL_BLOCKS);
  const before = page.beforeHeight ?? 2_147_483_647;
  // Its payout days and the days its marker named a shielded coinbase, one span per day.
  const days = await pool.query<{ lo: number; hi: number; blocks: number }>(
    `SELECT min(lo) AS lo, max(hi) AS hi, sum(blocks)::int AS blocks
       FROM (SELECT day, first_height AS lo, last_height AS hi, blocks FROM mining_day_payout
              WHERE day >= $2::date AND kind = 'transparent' AND address = ANY($1::text[])
             UNION ALL
             SELECT day, first_height, last_height, blocks FROM mining_day_shielded_pool
              WHERE day >= $2::date AND mining_pool = $4) d
      GROUP BY day HAVING min(lo) < $3 ORDER BY day DESC LIMIT ${POOL_BLOCK_DAYS}`,
    [addresses, floor, before, miningPool],
  );
  const ranges: { lo: number; hi: number }[] = [];
  let found = 0;
  for (const d of days.rows) {
    ranges.push({ lo: d.lo, hi: Math.min(d.hi, before - 1) });
    if (d.hi < before) found += d.blocks;
    if (found >= limit) break;
  }
  if (ranges.length === 0) return [];
  const { rows } = await pool.query<{
    height: number;
    timestamp: string;
    miner_address: string | null;
    shielded: boolean;
    reward: string | null;
  }>(
    // One primary-key range scan per day. The inner LIMIT keeps the subquery from being flattened:
    // as a plain join the planner walks the key backward from the tip with the ranges as a
    // filter, which for a pool that stopped mining months ago reads most of the table. A shielded
    // coinbase is the pool's when its marker names it, its reward what it paid into the pools.
    `SELECT b.height, b.timestamp::text AS timestamp, b.miner_address, b.shielded,
            b.reward::text AS reward
       FROM unnest($2::int[], $3::int[]) AS r(lo, hi)
      CROSS JOIN LATERAL (
        SELECT b.height, b.timestamp, b.miner_address, b.miner_kind = 'shielded' AS shielded,
               ${MINER_REWARD_SQL} AS reward
          FROM block b
          LEFT JOIN tx c
            ON c.block_height = CASE WHEN b.miner_kind = 'shielded' THEN b.height END
           AND c.is_coinbase
         WHERE b.height BETWEEN r.lo AND r.hi
           AND ((b.miner_kind = 'transparent' AND b.miner_address = ANY($1::text[]))
                OR (b.miner_kind = 'shielded' AND $5::text IS NOT NULL
                    AND ${shieldedPoolSql({ kind: "b.miner_kind", tag: "b.coinbase_tag", height: "b.height" }, 6)} = $5))
         ORDER BY b.height DESC LIMIT ${POOL_BLOCKS}
      ) b
      ORDER BY b.height DESC LIMIT $4`,
    [
      addresses,
      ranges.map((r) => r.lo),
      ranges.map((r) => r.hi),
      limit,
      miningPool,
      ...markerParams(),
    ],
  );
  return rows.map((r) => ({
    height: r.height,
    timestamp: Number(r.timestamp),
    address: r.shielded ? "" : (r.miner_address ?? ""),
    ...(r.shielded ? { shieldedCoinbase: true } : {}),
    rewardZat: n(r.reward),
  }));
}
