import {
  groupMiners,
  minerValueUsd,
  NO_ADDRESS_GROUP,
  SHIELDED_GROUP,
  UNATTRIBUTED_GROUP,
  type MinersGrouping,
  type MinerSeries,
  type MinersOverview,
  type MinersWindowKey,
  type MinerUsdParts,
} from "@/domain";
import { formatUsd, formatUsdCompact, formatZecTwo, formatZecWhole } from "@/lib/format";
import {
  miningGroupClass,
  miningPoolColourKey,
  OTHER_POOLS_KEY,
  OWN_HUE_POOLS,
} from "@/lib/mining-pool-palette";
import { MINING_POOLS } from "@/domain";

export const WINDOW_LABELS: Record<MinersWindowKey, string> = {
  "7d": "7D",
  "30d": "30D",
  "90d": "90D",
  "1y": "1Y",
  all: "ALL",
};

/** One colour band: a pool with its own hue, "other pools", unattributed, shielded or no address. */
export interface ShareSegment {
  key: string;
  label: string;
  blocks: number;
  className: string;
}

const NAMES: Record<string, string> = {
  [OTHER_POOLS_KEY]: "other pools",
  [UNATTRIBUTED_GROUP]: "unattributed",
  // What no pool's own tag names: a named shielded coinbase is in its pool's band.
  [SHIELDED_GROUP]: "unnamed shielded",
  [NO_ADDRESS_GROUP]: "no address",
};

/** The display name of a colour key. */
export function segmentLabel(key: string): string {
  return NAMES[key] ?? MINING_POOLS[key as keyof typeof MINING_POOLS]?.name ?? key;
}

/** The fixed order bands stack in: hue pools, other pools, then the groups that are not pools. */
export const SEGMENT_ORDER: readonly string[] = [
  ...OWN_HUE_POOLS,
  OTHER_POOLS_KEY,
  UNATTRIBUTED_GROUP,
  NO_ADDRESS_GROUP,
  SHIELDED_GROUP,
];

/**
 * The window's blocks as colour bands, in the fixed order. Pools without a hue of their own, and
 * labelled addresses under a pool id this site does not know, fold into "other pools" (they are
 * pools, by the API's registry); unattributed addresses stay one neutral band.
 */
export function shareSegments(overview: MinersOverview, grouped: MinersGrouping): ShareSegment[] {
  const blocks = new Map<string, number>();
  const add = (key: string, n: number) => blocks.set(key, (blocks.get(key) ?? 0) + n);
  for (const g of grouped.pools) add(miningPoolColourKey(g.pool.id), g.blocks);
  for (const s of grouped.strays) add(OTHER_POOLS_KEY, s.blocks);
  add(UNATTRIBUTED_GROUP, overview.unattributed.blocks);
  add(NO_ADDRESS_GROUP, overview.noAddressBlocks);
  // Only what no pool's marker names: the named ones are in their pool's band.
  add(SHIELDED_GROUP, grouped.unnamedShielded.blocks);
  return SEGMENT_ORDER.filter((k) => (blocks.get(k) ?? 0) > 0).map((key) => ({
    key,
    label: segmentLabel(key),
    blocks: blocks.get(key)!,
    className: miningGroupClass(key),
  }));
}

export function grouped(overview: MinersOverview): MinersGrouping {
  return groupMiners(overview);
}

/**
 * USD for an amount, valued as `minerValueUsd` values it: "$1.2M", "≥ $1.2M" when some days had
 * no close, or null when it cannot be stated.
 */
export function usdText(
  rewardZat: number | null,
  parts: MinerUsdParts,
  livePriceUsd: number | null,
  compact = false,
): string | null {
  const v = minerValueUsd(rewardZat, parts, livePriceUsd);
  if (v === null) return null;
  return `${v.floor ? "≥ " : ""}${compact ? formatUsdCompact(v.usd) : formatUsd(v.usd)}`;
}

/**
 * A payout amount for a table cell: whole ZEC from 100 up (a pool's month is thousands, and the
 * zatoshis would only widen the column), two decimals below, so a small payout never reads as 0.
 */
export function zecShort(zat: number): string {
  return Math.abs(zat) >= 100 * 1e8 ? formatZecWhole(zat) : formatZecTwo(zat);
}

/** The colour keys a series carries, in stacking order: pools fold by their colour key. */
export function seriesKey(group: string): string {
  if (group === UNATTRIBUTED_GROUP || group === SHIELDED_GROUP || group === NO_ADDRESS_GROUP) {
    return group;
  }
  return miningPoolColourKey(group);
}

/** Blocks per colour key per period, in `SEGMENT_ORDER`, keys with no block dropped. */
export function seriesBands(series: MinerSeries): { key: string; blocks: number[] }[] {
  return SEGMENT_ORDER.map((key) => ({
    key,
    blocks: series.periods.map((p) =>
      series.points
        .filter((x) => x.period === p.period && seriesKey(x.group) === key)
        .reduce((s, x) => s + x.blocks, 0),
    ),
  })).filter((b) => b.blocks.some((v) => v > 0));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Nov 26" for an axis, "Nov 2026" for a readout, from a period's first day. */
export function monthLabel(period: string, long = false): string {
  const m = MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
  return `${m} ${long ? period.slice(0, 4) : period.slice(2, 4)}`;
}

/** "5 Nov" for an axis, "5 Nov 2026" for a readout. */
export function dayLabel(day: string, long = false): string {
  const m = MONTHS[Number(day.slice(5, 7)) - 1] ?? day;
  return `${Number(day.slice(8, 10))} ${m}${long ? ` ${day.slice(0, 4)}` : ""}`;
}

/**
 * Every payout the window states: the transparent addresses and the shielded coinbases together.
 * `blocks` is how many blocks the sum covers; `complete` says it is every block in the window,
 * which a bare-key payout (its take is not settled) or a block with no recorded miner breaks.
 * Without the shielded figure (an older API, or a coinbase not indexed yet) there is no sum, never
 * a transparent-only one passed off as all.
 */
export function allPayouts(overview: MinersOverview): {
  rewardZat: number | null;
  usd: MinersOverview["transparent"]["usd"];
  blocks: number;
  complete: boolean;
} {
  const { transparent, shielded } = overview;
  // From the window's own counts, not a sum of separately read rows, which a tracker commit
  // between two reads can skew.
  const complete = overview.noAddressBlocks === 0 && overview.unrecordedBlocks === 0;
  const blocks = overview.blocks - overview.noAddressBlocks - overview.unrecordedBlocks;
  if (overview.shieldedBlocks === 0) {
    return { rewardZat: transparent.rewardZat, usd: transparent.usd, blocks, complete };
  }
  if (shielded === undefined || transparent.rewardZat === null || shielded.rewardZat === null) {
    return { rewardZat: null, usd: transparent.usd, blocks, complete };
  }
  return {
    rewardZat: transparent.rewardZat + shielded.rewardZat,
    usd: {
      closedUsd: transparent.usd.closedUsd + shielded.usd.closedUsd,
      unpricedZat: transparent.usd.unpricedZat + shielded.usd.unpricedZat,
      todayZat: transparent.usd.todayZat + shielded.usd.todayZat,
    },
    blocks,
    complete,
  };
}
