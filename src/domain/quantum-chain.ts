import { apportion } from "./quantum";

/**
 * What the chain itself says about quantum readiness, beside the plan in `quantum-roadmap.ts`:
 * whose public key is already on chain, the post-quantum coins NU8 introduced, and what a
 * post-quantum spend costs. Every figure is read from the chain index at a named block.
 */

/** ZEC and address counts for one part of the transparent pool. */
export interface QuantumKeyPart {
  zat: number;
  /** Funded addresses (zero-balance addresses are not kept). Null where a part has no address. */
  addresses: number | null;
}

/**
 * The transparent pool at one block, split by whether the public key behind the coins has
 * appeared on chain. The four parts add up to the node's transparent pool to the zatoshi; a read
 * that did not is never stored.
 *
 * An address whose received total exceeds its balance has spent, and a transparent spend puts the
 * public key on chain (for a P2SH address, the key or the script). An address no spend has come
 * from has published only a hash of its key. A spend of exactly zero would be missed, so the first
 * part is a floor. Outputs with no address (bare public keys, multisig) carry their keys in the
 * output script itself, so their keys are on chain by construction; OP_RETURN outputs carry none
 * and hold nothing spendable.
 */
export interface QuantumKeyStatus {
  height: number;
  /** Header time of `height`, unix seconds. */
  timestamp: number;
  /** The node's transparent pool at `height`. */
  transparentPoolZat: number;
  keyOnChain: QuantumKeyPart;
  /** No spend has come from the address, so no spend has shown its key. */
  neverSpent: QuantumKeyPart;
  /** Outputs with no address: bare keys and multisig (key in the script), OP_RETURN. No addresses. */
  otherScripts: QuantumKeyPart;
  /** Post-quantum (Bonsai) outputs; `addresses` counts funded locks. */
  postQuantum: QuantumKeyPart;
}

/** One stored day of the key-on-chain share: the last read of that UTC day. */
export interface QuantumKeyShareDay {
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  height: number;
  keyOnChainZat: number;
  transparentPoolZat: number;
}

/** One step of the post-quantum balance: the balance at the close of a bucket. */
export interface QuantumPqPoint {
  /** Start of the bucket, unix seconds; `balanceZat` is the balance at its close. */
  at: number;
  balanceZat: number;
}

export type QuantumPqGrain = "hour" | "day";

/** Post-quantum coins since NU8, at the index's tip. */
export interface QuantumPostQuantum {
  height: number;
  timestamp: number;
  balanceZat: number;
  fundedAddresses: number;
  spends: number;
  nu8Height: number;
  /** Header time of the NU8 block, unix seconds. */
  nu8Timestamp: number;
  grain: QuantumPqGrain;
  points: QuantumPqPoint[];
}

/** Medians for one kind of simple spend. */
export interface QuantumSpendMedians {
  /** Transactions in the sample. */
  spends: number;
  medianBytes: number | null;
  /** Null when no transaction in the sample has a known fee. */
  medianFeeZat: number | null;
}

/**
 * What a post-quantum spend costs against a legacy one: non-coinbase transparent transactions with
 * one input and one or two outputs, split by whether that input is post-quantum. The window is
 * since NU8 while that is under 30 days, then the trailing 30 days.
 */
export interface QuantumSpendCost {
  fromHeight: number;
  toHeight: number;
  window: "since-nu8" | "trailing-30-days";
  postQuantum: QuantumSpendMedians;
  legacy: QuantumSpendMedians;
  /** All transactions in the window, and those with a post-quantum input or output. */
  transactions: number;
  postQuantumTransactions: number;
  bytes: number;
  postQuantumBytes: number;
  /** When the tracker computed it, unix seconds. */
  computedAt: number;
}

/** The four parts of the chain read, each read on its own. */
export type QuantumChainPart = "keyStatus" | "keyShareHistory" | "postQuantum" | "spendCost";

export const QUANTUM_CHAIN_PARTS: readonly QuantumChainPart[] = [
  "keyStatus",
  "keyShareHistory",
  "postQuantum",
  "spendCost",
];

/**
 * Everything `/quantum`'s chain sections read. A part is null when nothing is stored yet or when
 * its read failed with no earlier good value to keep; `failed` says which, so the two are never
 * described alike. A part kept from an earlier read still names its own block.
 */
export interface QuantumChainAnalytics {
  /** Parts whose newest read failed with nothing earlier to show. Absent from an older API. */
  failed?: QuantumChainPart[];
  /** Parts whose newest read failed and that show an earlier read instead. Absent from an older API. */
  kept?: QuantumChainPart[];
  keyStatus: QuantumKeyStatus | null;
  /** Oldest first. Empty until the tracker's first day; null when it could not be read. */
  keyShareHistory: QuantumKeyShareDay[] | null;
  postQuantum: QuantumPostQuantum | null;
  spendCost: QuantumSpendCost | null;
}

const pct = (part: number, whole: number): number | null =>
  whole > 0 ? (part / whole) * 100 : null;

/** The key-on-chain share of the transparent pool, in percent. */
export function keyOnChainSharePct(status: QuantumKeyStatus): number | null {
  return pct(status.keyOnChain.zat, status.transparentPoolZat);
}

/** A part's share of the transparent pool, in percent. */
export function keyPartSharePct(status: QuantumKeyStatus, part: QuantumKeyPart): number | null {
  return pct(part.zat, status.transparentPoolZat);
}

/** Whether the four parts add up to the pool: the condition for storing a read at all. */
export function keyStatusReconciles(status: QuantumKeyStatus): boolean {
  const { keyOnChain, neverSpent, otherScripts, postQuantum } = status;
  return (
    keyOnChain.zat + neverSpent.zat + otherScripts.zat + postQuantum.zat ===
      status.transparentPoolZat &&
    [keyOnChain, neverSpent, otherScripts, postQuantum].every((p) => p.zat >= 0)
  );
}

/** A stored day's share, in percent. */
export function keyShareDayPct(day: QuantumKeyShareDay): number | null {
  return pct(day.keyOnChainZat, day.transparentPoolZat);
}

/** How many times larger a post-quantum spend's median size is than a legacy one's. */
export function spendSizeMultiple(cost: QuantumSpendCost): number | null {
  const pq = cost.postQuantum.medianBytes;
  const legacy = cost.legacy.medianBytes;
  return pq === null || legacy === null || legacy <= 0 ? null : pq / legacy;
}

/** The extra bytes a post-quantum spend carries over a legacy one, at the medians. */
export function spendSizeExtraBytes(cost: QuantumSpendCost): number | null {
  const pq = cost.postQuantum.medianBytes;
  const legacy = cost.legacy.medianBytes;
  return pq === null || legacy === null ? null : pq - legacy;
}

export function postQuantumTxSharePct(cost: QuantumSpendCost): number | null {
  return pct(cost.postQuantumTransactions, cost.transactions);
}

export function postQuantumByteSharePct(cost: QuantumSpendCost): number | null {
  return pct(cost.postQuantumBytes, cost.bytes);
}

/** "day 3": the day of NU8's era `at` falls in, counting the activation day as day 1. */
export function daysSinceNu8(nu8Timestamp: number, at: number): number {
  return Math.max(1, Math.floor((at - nu8Timestamp) / 86_400) + 1);
}

/** Hourly buckets while fewer than this many days have passed since NU8, daily closes after. */
export const PQ_HOURLY_DAYS = 14;

const HOUR = 3_600;
const DAY = 86_400;

/**
 * The post-quantum balance as a step line, from the net change per hour. Hourly while NU8 is
 * under `PQ_HOURLY_DAYS` days old, daily closes after; empty buckets carry the balance forward, so
 * the line steps only where the chain moved. Ends at `until`'s bucket.
 */
export function pqBalanceSteps(
  hourlyDeltas: readonly { hour: number; deltaZat: number }[],
  nu8Timestamp: number,
  until: number,
): { grain: QuantumPqGrain; points: QuantumPqPoint[] } {
  const grain: QuantumPqGrain = until - nu8Timestamp < PQ_HOURLY_DAYS * DAY ? "hour" : "day";
  const size = grain === "hour" ? HOUR : DAY;
  const first = Math.floor(nu8Timestamp / size) * size;
  const last = Math.floor(until / size) * size;
  const byBucket = new Map<number, number>();
  for (const d of hourlyDeltas) {
    // Miner timestamps are loosely ordered: a block stamped past `until` or before NU8's own
    // stamp still moved the balance, so it lands in the nearest bucket rather than going missing
    // and leaving the last step short of the balance.
    const bucket = Math.min(last, Math.max(first, Math.floor(d.hour / size) * size));
    byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + d.deltaZat);
  }
  const points: QuantumPqPoint[] = [];
  let balance = 0;
  for (let at = first; at <= last; at += size) {
    balance += byBucket.get(at) ?? 0;
    points.push({ at, balanceZat: balance });
  }
  return { grain, points };
}

export type QuantumKeyPartId = "keyOnChain" | "neverSpent" | "otherScripts" | "postQuantum";

export const QUANTUM_KEY_PART_IDS: readonly QuantumKeyPartId[] = [
  "keyOnChain",
  "neverSpent",
  "otherScripts",
  "postQuantum",
];

/** A part as the table shows it: whole ZEC (apportioned) and hundredths of a percent. */
export interface QuantumKeyPartShown {
  id: QuantumKeyPartId;
  zat: number;
  wholeZec: number;
  hundredths: number;
  addresses: number | null;
}

/**
 * Whole-ZEC figures apportioned so the shown parts add up to the shown total exactly: rounding each
 * on its own can leave the rows one ZEC short of the total line, on a table whose point is that they
 * are the whole pool. Shares are rounded to hundredths of a percent each.
 */
export function keyStatusShown(status: QuantumKeyStatus): {
  parts: QuantumKeyPartShown[];
  totalWholeZec: number;
} {
  const zats = QUANTUM_KEY_PART_IDS.map((id) => status[id].zat);
  const totalWholeZec = Math.round(status.transparentPoolZat / 1e8);
  const whole = apportion(zats, totalWholeZec);
  // Shares round on their own: the "<0.01%" rule covers the slivers, and apportioning hundredths
  // would move the headline row off its own rounding to make room for them.
  const hundredths = zats.map((z) =>
    status.transparentPoolZat > 0 ? Math.round((z / status.transparentPoolZat) * 10_000) : 0,
  );
  return {
    parts: QUANTUM_KEY_PART_IDS.map((id, i) => ({
      id,
      zat: zats[i]!,
      wholeZec: whole[i]!,
      hundredths: hundredths[i]!,
      addresses: status[id].addresses,
    })),
    totalWholeZec,
  };
}

/**
 * When a bucket's balance was read: its end, or `until` for the bucket still open. A step is
 * labelled by this, never by its start, which for the first bucket falls before NU8 activated.
 */
export function pqBucketClose(at: number, grain: QuantumPqGrain, until: number): number {
  return Math.min(at + (grain === "hour" ? HOUR : DAY), until);
}

/** The key-on-chain share rounded DOWN to one decimal, for the "at least" headline. */
export function keyOnChainShareFloorPct(status: QuantumKeyStatus): number | null {
  const pct = keyOnChainSharePct(status);
  return pct === null ? null : Math.floor(pct * 10) / 10;
}

/** UTC days from the first stored to the last, each the stored day or null where none was kept. */
export function keyShareDaysFilled(
  days: readonly QuantumKeyShareDay[],
): { day: string; record: QuantumKeyShareDay | null }[] {
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return [];
  const byDay = new Map(days.map((d) => [d.day, d]));
  const out: { day: string; record: QuantumKeyShareDay | null }[] = [];
  for (
    let t = Date.parse(`${first.day}T00:00:00Z`);
    t <= Date.parse(`${last.day}T00:00:00Z`);
    t += DAY * 1000
  ) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ day, record: byDay.get(day) ?? null });
  }
  return out;
}
