import { minerFeeShareZat } from "./consensus";
import { NU7_HEIGHT, nu6MinerSubsidyZat } from "./halving";
import { MINING_POOLS, type MiningPool, type MiningPoolId } from "./mining-pools";
import { DAY_SECONDS } from "./time";

/**
 * Who mined Zcash over a window of whole UTC days, and what their blocks paid them, grouped by
 * reviewed mining pool. Read from the daily payout rollup (`mining_day_payout`), never from blocks.
 *
 * A pool's figures add up its reviewed payout addresses (`MINING_POOL_LABELS`), right only if every
 * label is, and the shielded coinbases its own reviewed marker names (`SHIELDED_POOL_MARKERS`). A
 * transparent payout is never named from a coinbase tag. An address with no reviewed label stays its
 * own row inside "unattributed", never merged with another. A shielded coinbase is never attributed
 * to an address: ZIP 213 hides its payee, not its amount, so its reward is stated (`shielded`), and
 * the part no marker names stays one unnamed group (`groupMiners`).
 *
 * "Paid to miners" is `reward_zat`: what the coinbase paid the miner's address, the subsidy share
 * plus the miner's part of the fees (all of them before NU7, 40% from it). Funding streams, the
 * lockbox and the NSM's share of fees are not in it.
 */

export const MINERS_WINDOWS = ["7d", "30d", "90d", "1y", "all"] as const;
export type MinersWindowKey = (typeof MINERS_WINDOWS)[number];

/**
 * The windows served. 1Y and ALL opened once block 3,146,400's stored miner (the NU6.1 lockbox
 * disbursement multisig, under the old rule) was repaired; a window may be closed again here.
 */
export const MINERS_OPEN_WINDOWS: readonly MinersWindowKey[] = MINERS_WINDOWS;

/**
 * The first day any miners figure may include, or null for all of history. A date here holds every
 * server read to it, for a span whose stored miners cannot be trusted.
 */
export const MINERS_HISTORY_FROM_DAY: string | null = null;

export const MINERS_DEFAULT_WINDOW: MinersWindowKey = "30d";

const WINDOW_DAYS: Record<MinersWindowKey, number | null> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "1y": 365,
  all: null,
};

/** An open window, or the default for anything else (an unknown or closed value is not an error). */
export function parseMinersWindow(raw: string | undefined | null): MinersWindowKey {
  return MINERS_OPEN_WINDOWS.find((w) => w === raw) ?? MINERS_DEFAULT_WINDOW;
}

/** `/mining`'s windows on `/miners`: its rolling 24h and 3d have no whole-day form, so 7d. */
export function minersWindowFromMining(raw: string | undefined): MinersWindowKey {
  if (raw === undefined || raw === "24h" || raw === "3d") return "7d";
  return parseMinersWindow(raw);
}

/** `YYYY-MM-DD` of a unix second, in UTC. */
export function utcDayOf(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
}

/**
 * A window's days, `fromDay` and `toDay` inclusive: the last `n` UTC days, today (unfinished)
 * included, never before `MINERS_HISTORY_FROM_DAY`.
 */
export function minersWindowDays(
  key: MinersWindowKey,
  nowSec: number,
): { fromDay: string; toDay: string } {
  const today = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  const days = WINDOW_DAYS[key];
  const from = days === null ? "1970-01-01" : utcDayOf(today - (days - 1) * DAY_SECONDS);
  const floor = MINERS_HISTORY_FROM_DAY;
  return { fromDay: floor !== null && floor > from ? floor : from, toDay: utcDayOf(today) };
}

// ------------------------------------------------------------------------------------- USD

/**
 * A reward's USD value, in the parts it is valued from: each closed day's reward at that day's
 * stored close (summed server-side), and what cannot be valued that way. Today is decided by date,
 * never by a missing price row: the price feed stores an unfinished day's bar too.
 */
export interface MinerUsdParts {
  /** Σ reward × close over the window's closed days that have a stored close. */
  closedUsd: number;
  /** Reward on closed days with no stored close: left out of `closedUsd`, never priced at 0. */
  unpricedZat: number;
  /** Reward on today's unfinished UTC day, to be valued at the live price. */
  todayZat: number;
}

export interface MinerUsd {
  usd: number;
  /** Some reward had no close to value it at, so `usd` is a floor. */
  floor: boolean;
}

/**
 * Closed days at their own close, today at the live price. Null when the reward itself is not
 * known, or today has reward and there is no live price: a USD figure that silently left today out
 * would read as the whole window.
 */
export function minerValueUsd(
  rewardZat: number | null,
  parts: MinerUsdParts,
  livePriceUsd: number | null,
): MinerUsd | null {
  if (rewardZat === null) return null;
  if (parts.todayZat > 0 && livePriceUsd === null) return null;
  const today = parts.todayZat > 0 ? (parts.todayZat / 1e8) * livePriceUsd! : 0;
  return { usd: parts.closedUsd + today, floor: parts.unpricedZat > 0 };
}

// ------------------------------------------------------------------------- the overview

/** One payout address over the window. */
export interface MinerAddressRow {
  address: string;
  /** The reviewed pool the API's registry names it for, or null. A string, so skew degrades. */
  miningPool: string | null;
  blocks: number;
  /** Null unless every block carries the miner's reward. */
  rewardZat: number | null;
  /** The miner's fee share, included in `rewardZat`. Null unless every block's fees are known. */
  feeZat: number | null;
  firstHeight: number;
  lastHeight: number;
  usd: MinerUsdParts;
}

/** One reviewed pool's shielded coinbases over the window, named by its own marker. */
export interface MinerShieldedPoolRow {
  /** The pool id the API's marker registry names. A string, so skew degrades. */
  miningPool: string;
  blocks: number;
  rewardZat: number | null;
  feeZat: number | null;
  firstHeight: number;
  lastHeight: number;
  usd: MinerUsdParts;
}

export interface MinerTotals {
  blocks: number;
  addresses: number;
  rewardZat: number | null;
  feeZat: number | null;
  usd: MinerUsdParts;
}

export interface MinersOverview {
  window: MinersWindowKey;
  fromDay: string;
  /** Today, unfinished. */
  toDay: string;
  fromHeight: number | null;
  toHeight: number | null;
  daysComputed: number;
  daysExpected: number;
  /** Every block in the window, unrecorded ones included: the denominator of every share. */
  blocks: number;
  unrecordedBlocks: number;
  shieldedBlocks: number;
  /**
   * What the shielded coinbases (ZIP 213) paid their unnamed miners: public, though the payee is
   * not. Null reward or fees where a coinbase is not indexed yet. Absent from an API that predates
   * it, which the page shows as not measured.
   */
  shielded?: { rewardZat: number | null; feeZat: number | null; usd: MinerUsdParts };
  /**
   * The part of the shielded coinbases each reviewed pool's own marker names, one row per pool: a
   * subset of `shieldedBlocks`, never more. Absent from an API that predates it (none named).
   */
  shieldedPools?: MinerShieldedPoolRow[];
  /** Paid to a bare public key (until 2018): no address to group by. */
  noAddressBlocks: number;
  /** Every transparent payout address together. */
  transparent: MinerTotals;
  /** Every address the registry does not label. */
  unattributed: MinerTotals & { largest: MinerAddressRow[] };
  /** Every labelled address with a block in the window. */
  labelled: MinerAddressRow[];
  /** Blocks of the largest one, three and ten single addresses. */
  topBlocks: { top1: number; top3: number; top10: number };
  /** The addresses the API grouped as labelled, sorted: the site checks it against its own. */
  registry: string[];
}

export interface MiningPoolGroup {
  pool: MiningPool;
  /** Every block of the pool: its addresses' and the shielded coinbases its marker names. */
  blocks: number;
  rewardZat: number | null;
  feeZat: number | null;
  usd: MinerUsdParts;
  /** Its addresses with a block in the window, largest first. */
  addresses: MinerAddressRow[];
  /** The part of `blocks`, `rewardZat` and `feeZat` that is shielded coinbases its marker names. */
  shieldedBlocks: number;
  shieldedRewardZat: number | null;
  shieldedFeeZat: number | null;
  shieldedUsd: MinerUsdParts;
}

export interface GroupedMiners {
  pools: MiningPoolGroup[];
  /** Labelled by the API under a pool id this site does not know: shown as plain addresses. */
  strays: MinerAddressRow[];
}

/** The shielded coinbases no reviewed pool's marker names, over the window. */
export interface UnnamedShielded {
  blocks: number;
  /** Null when the shielded figure is not known, or any named part's is not. */
  rewardZat: number | null;
  feeZat: number | null;
  usd: MinerUsdParts;
}

export interface MinersGrouping extends GroupedMiners {
  unnamedShielded: UnnamedShielded;
}

const sumOrNull = (values: (number | null)[]) =>
  values.some((v) => v === null) ? null : values.reduce<number>((s, v) => s + v!, 0);

const sumParts = (parts: MinerUsdParts[]): MinerUsdParts => ({
  closedUsd: parts.reduce((s, p) => s + p.closedUsd, 0),
  unpricedZat: parts.reduce((s, p) => s + p.unpricedZat, 0),
  todayZat: parts.reduce((s, p) => s + p.todayZat, 0),
});

const isMiningPoolId = (id: string): id is MiningPoolId => Object.hasOwn(MINING_POOLS, id);

/**
 * Labelled rows, and the marker-named shielded rows, summed by pool, largest first. Only rows the
 * API labelled enter a pool; an address row whose pool id this site does not know is returned
 * apart, never folded into a pool or into unattributed (whose sums the API computed without it). A
 * shielded row under an unknown id is dropped here, and `groupMiners` leaves it unnamed.
 */
export function groupMinersByPool(
  rows: readonly MinerAddressRow[],
  shielded: readonly MinerShieldedPoolRow[] = [],
): GroupedMiners {
  const byPool = new Map<
    MiningPoolId,
    { addresses: MinerAddressRow[]; shielded: MinerShieldedPoolRow[] }
  >();
  const entry = (id: MiningPoolId) => {
    let e = byPool.get(id);
    if (e === undefined) byPool.set(id, (e = { addresses: [], shielded: [] }));
    return e;
  };
  const strays: MinerAddressRow[] = [];
  for (const row of rows) {
    if (row.miningPool !== null && isMiningPoolId(row.miningPool)) {
      entry(row.miningPool).addresses.push(row);
    } else strays.push(row);
  }
  for (const row of shielded) {
    if (isMiningPoolId(row.miningPool)) entry(row.miningPool).shielded.push(row);
  }
  const pools = [...byPool].map(([id, { addresses, shielded: named }]): MiningPoolGroup => {
    const all = [...addresses, ...named];
    return {
      pool: MINING_POOLS[id],
      blocks: all.reduce((s, a) => s + a.blocks, 0),
      rewardZat: sumOrNull(all.map((a) => a.rewardZat)),
      feeZat: sumOrNull(all.map((a) => a.feeZat)),
      usd: sumParts(all.map((a) => a.usd)),
      addresses: [...addresses].sort(
        (a, b) => b.blocks - a.blocks || (a.address < b.address ? -1 : 1),
      ),
      shieldedBlocks: named.reduce((s, a) => s + a.blocks, 0),
      shieldedRewardZat: sumOrNull(named.map((a) => a.rewardZat)),
      shieldedFeeZat: sumOrNull(named.map((a) => a.feeZat)),
      shieldedUsd: sumParts(named.map((a) => a.usd)),
    };
  });
  pools.sort((a, b) => b.blocks - a.blocks || a.pool.name.localeCompare(b.pool.name));
  return { pools, strays };
}

const minus = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);

/**
 * The overview by pool, the one grouping the page and `/v1` both read: each pool its addresses
 * plus the shielded coinbases its marker names, and what of the shielded coinbases no marker
 * names. The kind totals (`shieldedBlocks`, `shielded`) keep their meaning; the unnamed part is
 * them less what entered a pool, so the pools, unattributed, the unnamed part, no-address and
 * unrecorded blocks partition the window's blocks.
 */
export function groupMiners(o: MinersOverview): MinersGrouping {
  const grouped = groupMinersByPool(o.labelled, o.shieldedPools ?? []);
  const named = grouped.pools;
  const usd = o.shielded?.usd ?? { closedUsd: 0, unpricedZat: 0, todayZat: 0 };
  const namedUsd = sumParts(named.map((g) => g.shieldedUsd));
  return {
    ...grouped,
    unnamedShielded: {
      blocks: o.shieldedBlocks - named.reduce((s, g) => s + g.shieldedBlocks, 0),
      rewardZat: minus(
        o.shielded?.rewardZat ?? null,
        sumOrNull(named.map((g) => g.shieldedRewardZat)),
      ),
      feeZat: minus(o.shielded?.feeZat ?? null, sumOrNull(named.map((g) => g.shieldedFeeZat))),
      usd: {
        closedUsd: usd.closedUsd - namedUsd.closedUsd,
        unpricedZat: usd.unpricedZat - namedUsd.unpricedZat,
        todayZat: usd.todayZat - namedUsd.todayZat,
      },
    },
  };
}

/** A share in percent of the window's blocks, or null when the window has none. */
export function blockSharePct(blocks: number, of: number): number | null {
  return of > 0 ? (100 * blocks) / of : null;
}

// ---------------------------------------------------------------------------- the series

/** A group in the series: a pool id, or one of these. */
export type MinerSeriesGroup = string;
export const UNATTRIBUTED_GROUP = "unattributed";
export const SHIELDED_GROUP = "shielded";
export const NO_ADDRESS_GROUP = "no-address";

export interface MinerSeriesPoint {
  /** The period's first day, `YYYY-MM-DD`. */
  period: string;
  /**
   * A pool, or a group that is not one. A pool's point holds the shielded coinbases its marker
   * names, so `shielded` holds only those no marker names.
   */
  group: MinerSeriesGroup;
  blocks: number;
  rewardZat: number | null;
  feeZat: number | null;
  /**
   * On a pool's point, the part of the figures above that is shielded coinbases its marker names.
   * Absent when there are none, and from an API that predates them.
   */
  shieldedBlocks?: number;
  shieldedRewardZat?: number | null;
  shieldedFeeZat?: number | null;
}

export interface MinerSeriesPeriod {
  period: string;
  /** Every block in the period, unrecorded ones included. */
  blocks: number;
  firstHeight: number | null;
  lastHeight: number | null;
  /** The period still running (it holds today). */
  partial: boolean;
}

export interface MinerSeries {
  interval: "month" | "day";
  fromDay: string;
  toDay: string;
  periods: MinerSeriesPeriod[];
  points: MinerSeriesPoint[];
}

/** Every group's blocks per period, as a share of the period's blocks (0 where it had none). */
export function seriesSharePct(series: MinerSeries, group: MinerSeriesGroup): number[] {
  return series.periods.map((p) => {
    const n = series.points.find((x) => x.period === p.period && x.group === group)?.blocks ?? 0;
    return blockSharePct(n, p.blocks) ?? 0;
  });
}

/**
 * What transparent payouts took per period: reward and fees summed over every group with an
 * address, less the shielded coinbases a pool's marker names. Null for a period where any row's
 * amount is not known; never a partial sum.
 */
export function seriesTransparent(
  series: MinerSeries,
): { period: string; rewardZat: number | null; feeZat: number | null; blocks: number }[] {
  return series.periods.map((p) => {
    const rows = series.points
      .filter(
        (x) => x.period === p.period && x.group !== SHIELDED_GROUP && x.group !== NO_ADDRESS_GROUP,
      )
      .map((r) => ({
        blocks: r.blocks - (r.shieldedBlocks ?? 0),
        rewardZat: minus(r.rewardZat, r.shieldedBlocks ? (r.shieldedRewardZat ?? null) : 0),
        feeZat: minus(r.feeZat, r.shieldedBlocks ? (r.shieldedFeeZat ?? null) : 0),
      }))
      .filter((r) => r.blocks > 0);
    return {
      period: p.period,
      blocks: rows.reduce((s, r) => s + r.blocks, 0),
      rewardZat: rows.length === 0 ? null : sumOrNull(rows.map((r) => r.rewardZat)),
      feeZat: rows.length === 0 ? null : sumOrNull(rows.map((r) => r.feeZat)),
    };
  });
}

/** The index of the period holding NU7's first block, or null when the series does not. */
export function nu7PeriodIndex(series: MinerSeries): number | null {
  const i = series.periods.findIndex(
    (p) =>
      p.firstHeight !== null &&
      p.lastHeight !== null &&
      p.firstHeight <= NU7_HEIGHT &&
      p.lastHeight >= NU7_HEIGHT,
  );
  return i < 0 ? null : i;
}

// -------------------------------------------------------------------------- one pool

export interface MiningPoolBlock {
  height: number;
  timestamp: number;
  /** The payout address; "" on a shielded coinbase, which has none. */
  address: string;
  /** A shielded coinbase the pool's marker names. Absent from an API that predates it. */
  shieldedCoinbase?: boolean;
  /** Null when the block's miner reward is not recorded. */
  rewardZat: number | null;
}

export interface MiningPoolBlocks {
  miningPool: string;
  /** Newest first. */
  blocks: MiningPoolBlock[];
}

// -------------------------------------------------------------------------- at the tip

/** The miner's percentage of a block's fees at `height` on mainnet (ZIP 235): 100, or 40 from NU7. */
export function minerFeeSharePct(height: number): number {
  return minerFeeShareZat("mainnet", height, 100);
}

/** The miner's subsidy per block just before NU7: what the tip strip says it "was". */
export const MINER_SUBSIDY_BEFORE_NU7_ZAT = nu6MinerSubsidyZat(NU7_HEIGHT - 1);

// ------------------------------------------------------------------- pools to a majority

/** The share of a period's blocks the majority figure counts pools up to. */
export const MAJORITY_PCT = 51;

/**
 * How many reviewed pools, largest first, mined a majority of one period's blocks.
 *
 * Every block of the period is in the denominator: unattributed, shielded-coinbase, no-address and
 * unrecorded ones too. Attributing any of them could only raise some pool's count, so the number of
 * pools needed can only fall: `pools` is a maximum. When every reviewed pool together mined less
 * than `MAJORITY_PCT`, the answer would rest on how the rest is split, and `pools` is null.
 */
export interface PoolMajority {
  period: string;
  partial: boolean;
  /** Every block in the period: the denominator. */
  blocks: number;
  /** Reviewed pools, largest first, whose blocks reach the majority; null when they never do. */
  pools: number | null;
  /** What those pools mined; when `pools` is null, what every reviewed pool mined. */
  poolsBlocks: number;
  /** The largest reviewed pool's blocks, and the largest three's. */
  top1Blocks: number;
  top3Blocks: number;
  /** Every reviewed pool's blocks together. */
  reviewedBlocks: number;
}

/** Each period's `PoolMajority`, in the series' order. */
export function poolsToMajority(series: MinerSeries): PoolMajority[] {
  const byPeriod = new Map<string, number[]>();
  for (const p of series.points) {
    if (!isMiningPoolId(p.group) || p.blocks <= 0) continue;
    byPeriod.set(p.period, [...(byPeriod.get(p.period) ?? []), p.blocks]);
  }
  return series.periods.map((p) => {
    const counts = (byPeriod.get(p.period) ?? []).sort((a, b) => b - a);
    const sum = (n: number) => counts.slice(0, n).reduce((s, b) => s + b, 0);
    const reviewedBlocks = sum(counts.length);
    let pools: number | null = null;
    let running = 0;
    for (let i = 0; i < counts.length; i++) {
      running += counts[i]!;
      // Integer comparison: 100 × part ≥ 51 × whole, so no rounding decides a boundary month.
      if (p.blocks > 0 && 100 * running >= MAJORITY_PCT * p.blocks) {
        pools = i + 1;
        break;
      }
    }
    return {
      period: p.period,
      partial: p.partial,
      blocks: p.blocks,
      pools,
      poolsBlocks: pools === null ? reviewedBlocks : sum(pools),
      top1Blocks: sum(1),
      top3Blocks: sum(3),
      reviewedBlocks,
    };
  });
}
