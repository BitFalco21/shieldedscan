import { DAY_SECONDS } from "./time";
import { ZIP2009_MARGINAL_FEE_ZAT, ZIP317_MARGINAL_FEE_ZAT } from "./zip317";

/**
 * How long transactions waited in this explorer's mempool before being mined, as our node saw it:
 * from the moment it accepted the transaction to our first poll that had the block as its tip. One
 * node's view, never the network's, and only over blocks that were watched as they arrived.
 */

/**
 * Fee tiers by zatoshis per action, over P = max(2, logical actions), edged by ZIP 317's two
 * marginal fees: the one in force, and the one before block 3,590,000. `unknown` is a fee or an action count we do not have: never a guessed tier.
 */
export const MEMPOOL_FEE_TIERS = ["under-1000", "1000-4999", "5000-plus", "unknown"] as const;
export type MempoolFeeTier = (typeof MEMPOOL_FEE_TIERS)[number];
/** A fee under `low × P` is the first tier, under `high × P` the second, else the third. */
export const MEMPOOL_FEE_TIER_EDGES_ZAT = {
  low: ZIP2009_MARGINAL_FEE_ZAT,
  high: ZIP317_MARGINAL_FEE_ZAT,
} as const;

export const MEMPOOL_WAIT_KINDS = ["transparent", "mixed", "shielded"] as const;
export type MempoolWaitKind = (typeof MEMPOOL_WAIT_KINDS)[number];

/** Why a block's transactions are left out, or that they are not. */
export const MEMPOOL_UNCOVERED_REASONS = [
  "tipNotSeen",
  "notWatching",
  "lateIndexing",
  "noStamp",
] as const;
export type MempoolUncoveredReason = (typeof MEMPOOL_UNCOVERED_REASONS)[number];

/** Fewest measured transactions a percentile or share is stated over; the 99th needs more. */
export const MEMPOOL_WAIT_MIN_SAMPLE = 100;
export const MEMPOOL_WAIT_P99_MIN_SAMPLE = 1_000;
/** The window the default answer and the /mempool line cover. */
export const MEMPOOL_WAIT_DEFAULT_DAYS = 7;

/** The waits a group counts transactions past, in seconds: 1, 5, 10, 30 and 60 minutes. */
export const MEMPOOL_WAIT_THRESHOLDS = [60, 300, 600, 1_800, 3_600] as const;

/** Waits of one group's measured transactions. Null percentiles: too few to state. */
export interface MempoolWaitGroup {
  transactions: number;
  p10Seconds: number | null;
  medianSeconds: number | null;
  p90Seconds: number | null;
  p99Seconds: number | null;
  /** Of `transactions`: mined in the next block after arriving, and within the next two. */
  nextBlock: number;
  withinTwoBlocks: number;
}

/** The slow end of a window: how many measured waits passed each threshold, and the longest. */
export interface MempoolWaitTail {
  /** One count per `MEMPOOL_WAIT_THRESHOLDS`, each strictly longer than its threshold. */
  over: number[];
  longestSeconds: number | null;
}

/** What became of the transactions first seen in the window, mined or not. */
export interface MempoolArrivals {
  seen: number;
  /** Left our node's mempool and are in no block, as of when their day was last computed. */
  leftUnmined: number;
  /** In the mempool still, or gone at a block we have not indexed yet. */
  stillHeld: number;
}

export interface MempoolWaitCoverage {
  blocks: number;
  blocksCovered: number;
  /** Non-coinbase transactions in all the window's blocks, and in the covered ones. */
  transactions: number;
  transactionsCovered: number;
  uncoveredBlocks: Record<MempoolUncoveredReason, number>;
  uncoveredTransactions: Record<MempoolUncoveredReason, number>;
  /** The covered transactions, each exactly one of these. */
  measured: number;
  unseen: number;
  censored: number;
  inconsistent: number;
}

export interface MempoolWaits {
  /** UTC days, `to` exclusive. */
  from: string;
  to: string;
  /** When the recorder first watched (unix s), or null if it never has. */
  recordingSince: number | null;
  /** Days of the window recording could cover, and how many of them are computed and final. */
  daysExpected: number;
  daysComputed: number;
  daysFinal: number;
  /** Null when no day in the window was recorded: unmeasured, never zeros. */
  coverage: MempoolWaitCoverage | null;
  overall: MempoolWaitGroup;
  byFeeTier: Record<MempoolFeeTier, MempoolWaitGroup>;
  byKind: Record<MempoolWaitKind, MempoolWaitGroup>;
  arrivals: MempoolArrivals;
  arrivalsByFeeTier: Record<MempoolFeeTier, MempoolArrivals>;
}

/**
 * What "no faster" allows, and over how many transactions. The claim is one-sided, so the 5,000+
 * tier may be ahead by little more than a poll's rounding, and behind by more.
 */
export const FEE_COMPARISON = {
  minSample: 1_000,
  medianSeconds: { faster: 2, slower: 5 },
  p90Seconds: { faster: 5, slower: 10 },
  nextBlockPoints: { faster: 2, slower: 5 },
  unminedPoints: 2,
  unknownPct: 5,
} as const;

/** The share of arrivals no block holds, in percent; null with none. */
export function unminedPct(a: MempoolArrivals): number | null {
  return a.seen === 0 ? null : (100 * (a.leftUnmined + a.stillHeld)) / a.seen;
}

/**
 * Whether the window supports "paying 5,000+ zats per action was no faster than paying
 * 1,000–4,999": both tiers well sampled, the higher ahead on no measure and alike on every one,
 * and few transactions whose tier is unknown. An observation about the window, never advice about a next transaction.
 */
export function higherFeeWasNoFaster(w: MempoolWaits): boolean {
  const low = w.byFeeTier["1000-4999"];
  const high = w.byFeeTier["5000-plus"];
  const c = FEE_COMPARISON;
  if (low.transactions < c.minSample || high.transactions < c.minSample) return false;
  if (w.byFeeTier.unknown.transactions * 100 > c.unknownPct * w.overall.transactions) return false;
  /** `lead` is how far ahead the higher tier was: negative when it was behind. */
  const noFaster = (lead: number, most: { faster: number; slower: number }) =>
    lead <= most.faster && -lead <= most.slower;
  const waited = (of: (g: MempoolWaitGroup) => number | null) => {
    const [l, h] = [of(low), of(high)];
    return l === null || h === null ? null : l - h;
  };
  const median = waited((g) => g.medianSeconds);
  const p90 = waited((g) => g.p90Seconds);
  const unmined = [
    unminedPct(w.arrivalsByFeeTier["1000-4999"]),
    unminedPct(w.arrivalsByFeeTier["5000-plus"]),
  ] as const;
  const nextPct = (g: MempoolWaitGroup) => (100 * g.nextBlock) / g.transactions;
  return (
    median !== null &&
    noFaster(median, c.medianSeconds) &&
    p90 !== null &&
    noFaster(p90, c.p90Seconds) &&
    noFaster(nextPct(high) - nextPct(low), c.nextBlockPoints) &&
    unmined[0] !== null &&
    unmined[1] !== null &&
    Math.abs(unmined[0] - unmined[1]) <= c.unminedPoints
  );
}

export interface MempoolWaitLine {
  days: number;
  medianSeconds: number;
  p90Seconds: number;
  noFaster: boolean;
}

/**
 * The /mempool page's line, or null when it cannot be stated: it says "last 7 days", so every one
 * of seven days must be final, and the newest no older than the day before yesterday: a day is
 * final once as many blocks as a reorg could replace have followed it.
 */
export function mempoolWaitLine(w: MempoolWaits, nowSec: number): MempoolWaitLine | null {
  const { medianSeconds, p90Seconds } = w.overall;
  if (medianSeconds === null || p90Seconds === null) return null;
  const to = Date.parse(`${w.to}T00:00:00Z`) / 1_000;
  const days = (to - Date.parse(`${w.from}T00:00:00Z`) / 1_000) / DAY_SECONDS;
  if (days !== MEMPOOL_WAIT_DEFAULT_DAYS || w.daysFinal !== days) return null;
  const today = Math.floor(nowSec / DAY_SECONDS) * DAY_SECONDS;
  if (to > today || to < today - DAY_SECONDS) return null;
  return { days, medianSeconds, p90Seconds, noFaster: higherFeeWasNoFaster(w) };
}
