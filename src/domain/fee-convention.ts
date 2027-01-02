import { nonTransparentBytes, type TxBundleShape } from "./tx-layout";
import {
  ZIP2009_MARGINAL_FEE_ZAT,
  ZIP317_GRACE_ACTIONS,
  ZIP317_INPUT_BYTES_PER_ACTION,
  ZIP317_MARGINAL_FEE_ZAT,
  ZIP317_OUTPUT_BYTES_PER_ACTION,
  compactSizeBytes,
  transparentOutputBytes,
  zip317LogicalActions,
  type Zip317Terms,
} from "./zip317";

/**
 * ZIP 317 logical actions for a confirmed transaction from its index row, and where the fee it
 * paid sits against the convention.
 *
 * The index stores no script bytes, so the transparent byte totals come from a residual:
 *
 *   R = size − nonTransparentBytes(version, era, counts) − cs(nIn) − cs(nOut)
 *     = Σ serialised input sizes + Σ serialised output sizes
 *
 * ZIP 317 needs the two sums apart. They are exact when one side is known: no inputs (out = R),
 * or every output a P2PKH or P2SH template (34 and 32 bytes; the node names only the exact 25-
 * and 23-byte scripts so). Otherwise only bounds hold (an input is at least 41 bytes, an output
 * at least 9), and the count is exact only when its least and greatest over the feasible split
 * agree; if not, the output scripts must be read from the node.
 *
 * The residual checks itself only when there are no inputs. Elsewhere it is held to the
 * predicates below, and a transaction that fails one is `inconsistent`: never in a bucket, and a
 * day holding one publishes nothing.
 */

/** What the index stores about a transaction's transparent side and its bundles. */
export interface IndexedTxShape extends TxBundleShape {
  sizeBytes: number;
  transparentInputs: number;
  outputsP2pkh: number;
  outputsP2sh: number;
  /** Outputs of any other type (nulldata, pubkey, multisig, nonstandard): their length varies. */
  outputsOther: number;
}

export type Zip317FromIndex =
  | { kind: "exact"; terms: Zip317Terms; logicalActions: number }
  /** The split cannot be pinned without the output scripts: fetch them from the node. */
  | { kind: "range"; minActions: number; maxActions: number }
  | { kind: "unmeasured"; reason: "unmodelled-version" | "inconsistent" };

/** The smallest a transparent input serialises to: outpoint 36, empty script 1, sequence 4. */
export const MIN_INPUT_BYTES = 41;
/** The smallest a transparent output serialises to: value 8, empty script 1. */
export const MIN_OUTPUT_BYTES = 9;
/** A P2PKH output (25-byte script) and a P2SH output (23-byte script), serialised. */
export const P2PKH_OUTPUT_BYTES = transparentOutputBytes(25);
export const P2SH_OUTPUT_BYTES = transparentOutputBytes(23);

/** The residual R, or null when the layout is not modelled. */
export function transparentResidualBytes(s: IndexedTxShape): number | null {
  const fixed = nonTransparentBytes(s);
  if (fixed === null) return null;
  return (
    s.sizeBytes - fixed - compactSizeBytes(s.transparentInputs) - compactSizeBytes(outputCount(s))
  );
}

/**
 * Whether a residual is consistent with the transaction's transparent counts. Exactly:
 *  - no inputs and no outputs: R = 0;
 *  - no inputs and every output P2PKH or P2SH: R = 34·nP2PKH + 32·nP2SH;
 *  - otherwise: R ≥ 41·nIn + 9·nOut, and the input bytes it leaves at most
 *    (R − 34·nP2PKH − 32·nP2SH − 9·nOther) are at least 41·nIn.
 */
export function residualConsistent(s: IndexedTxShape, residual: number): boolean {
  const nIn = s.transparentInputs;
  const nOut = outputCount(s);
  const known = P2PKH_OUTPUT_BYTES * s.outputsP2pkh + P2SH_OUTPUT_BYTES * s.outputsP2sh;
  if (nIn === 0 && nOut === 0) return residual === 0;
  if (nIn === 0 && s.outputsOther === 0) return residual === known;
  const maxInputBytes = residual - known - MIN_OUTPUT_BYTES * s.outputsOther;
  return (
    residual >= MIN_INPUT_BYTES * nIn + MIN_OUTPUT_BYTES * nOut &&
    maxInputBytes >= MIN_INPUT_BYTES * nIn
  );
}

function outputCount(s: IndexedTxShape): number {
  return s.outputsP2pkh + s.outputsP2sh + s.outputsOther;
}

function shieldedTerms(s: IndexedTxShape) {
  return {
    sproutJoinSplits: s.sproutJoinSplits,
    saplingSpends: s.saplingSpends,
    saplingOutputs: s.saplingOutputs,
    orchardActions: s.orchardActions,
    ironwoodActions: s.ironwoodActions,
  };
}

export function zip317FromIndex(s: IndexedTxShape): Zip317FromIndex {
  const residual = transparentResidualBytes(s);
  if (residual === null) return { kind: "unmeasured", reason: "unmodelled-version" };
  const nIn = s.transparentInputs;
  if (!residualConsistent(s, residual)) return { kind: "unmeasured", reason: "inconsistent" };

  const terms = (inputBytes: number, outputBytes: number): Zip317Terms => ({
    transparentInputBytes: inputBytes,
    transparentOutputBytes: outputBytes,
    ...shieldedTerms(s),
  });
  const exact = (inputBytes: number, outputBytes: number): Zip317FromIndex => {
    const t = terms(inputBytes, outputBytes);
    return { kind: "exact", terms: t, logicalActions: zip317LogicalActions(t) };
  };

  const known = P2PKH_OUTPUT_BYTES * s.outputsP2pkh + P2SH_OUTPUT_BYTES * s.outputsP2sh;
  if (nIn === 0) return exact(0, residual);
  if (s.outputsOther === 0) return exact(residual - known, known);

  // Outputs of variable length beside inputs: the output total lies in [lo, hi].
  const lo = known + MIN_OUTPUT_BYTES * s.outputsOther;
  const hi = residual - MIN_INPUT_BYTES * nIn;
  const { minActions, maxActions } = transparentActionRange(residual, lo, hi);
  const shielded = zip317LogicalActions(terms(0, 0));
  if (minActions === maxActions) {
    // Every split gives this count; the terms carry the low end as a representative split.
    return {
      kind: "exact",
      terms: terms(residual - lo, lo),
      logicalActions: minActions + shielded,
    };
  }
  return { kind: "range", minActions: minActions + shielded, maxActions: maxActions + shielded };
}

/**
 * The least and greatest transparent term max(ceil(in / 150), ceil(out / 34)) over the splits
 * out = o, in = residual − o for o in [lo, hi].
 *
 * The input term never rises with o and the output term never falls, so "input term ≤ output
 * term" is false and then true. Left of the first o where it holds the count is the input term,
 * which bottoms out just before it; from there on it is the output term, least at it. Searching
 * on the count itself would be wrong: both terms step, so the count has plateaus a search reads
 * as its floor. The greatest sits at an end. Exported for the property test.
 */
export function transparentActionRange(
  residual: number,
  lo: number,
  hi: number,
): { minActions: number; maxActions: number } {
  const inTerm = (o: number) => Math.ceil((residual - o) / ZIP317_INPUT_BYTES_PER_ACTION);
  const outTerm = (o: number) => Math.ceil(o / ZIP317_OUTPUT_BYTES_PER_ACTION);
  const count = (o: number) => Math.max(inTerm(o), outTerm(o));
  let a = lo;
  let b = hi + 1;
  while (a < b) {
    const m = Math.floor((a + b) / 2);
    if (inTerm(m) <= outTerm(m)) b = m;
    else a = m + 1;
  }
  // `a` is the first split where the output term leads, or hi + 1 if none does.
  const candidates: number[] = [];
  if (a > lo) candidates.push(inTerm(a - 1));
  if (a <= hi) candidates.push(outTerm(a));
  return { minActions: Math.min(...candidates), maxActions: Math.max(count(lo), count(hi)) };
}

// ---------------------------------------------------------------------- the fee's bucket

/** Zebra 7.2's relay floor per logical action: one node's policy, reported against, never the rule. */
export const ZEBRA_RELAY_FLOOR_PER_ACTION_ZAT = 400;

/** Where a fee sits against 400, 1,000 and 5,000 zat × max(2, actions). */
export const FEE_CONVENTION_BUCKETS = [
  "zero",
  "below-400",
  "below-1000",
  "at-1000",
  "below-5000",
  "at-5000",
  "above-5000",
] as const;
export type FeeConventionBucket = (typeof FEE_CONVENTION_BUCKETS)[number];

/** The bucket a fee falls in; null for a fee that is not a measurement (absent or negative). */
export function feeConventionBucket(
  feeZat: number | null,
  logicalActions: number,
): FeeConventionBucket | null {
  if (feeZat === null || !Number.isInteger(feeZat) || feeZat < 0) return null;
  const p = Math.max(ZIP317_GRACE_ACTIONS, logicalActions);
  if (feeZat === 0) return "zero";
  if (feeZat < ZEBRA_RELAY_FLOOR_PER_ACTION_ZAT * p) return "below-400";
  if (feeZat < ZIP2009_MARGINAL_FEE_ZAT * p) return "below-1000";
  if (feeZat === ZIP2009_MARGINAL_FEE_ZAT * p) return "at-1000";
  if (feeZat < ZIP317_MARGINAL_FEE_ZAT * p) return "below-5000";
  if (feeZat === ZIP317_MARGINAL_FEE_ZAT * p) return "at-5000";
  return "above-5000";
}

/**
 * Whether the zatoshi sums behind the buckets (fee paid, the convention, what was paid above and
 * below it, and each period's largest payment above it) are published. Stored either way; until
 * this is true, /v1, the chart and the agent state counts and shares only.
 */
export const PUBLISH_EXCESS_TOTALS = false;

/**
 * Why a share "at the convention" in an older period is not evidence of following ZIP 317: before
 * ZIP 317 wallets (zcashd 5.5.0, 2023), fees followed ZIP 313's flat 1,000 zat and older defaults
 * of 10,000, which land in these buckets by coincidence. ZIP 2009's 1,000 per action applies
 * from block 3,590,000, so a fee at 1,000 per action before it is likewise not evidence of
 * following ZIP 2009. One wording for /v1, the chart and the agent.
 */
export const FEE_CONVENTION_ERA_NOTES = [
  "Before ZIP 317 wallets (zcashd 5.5.0, 2023), fees followed ZIP 313's flat 1,000 zat and older defaults of 10,000; those fall into these buckets by coincidence, so a pre-2023 share at the convention is not evidence of following ZIP 317.",
  "ZIP 317's fee is 1,000 zat per action from block 3,590,000 (ZIP 2009); a fee at 1,000 per action before that block is not evidence of following it. `atConvention`, `belowConvention` and `aboveConvention` compare with 5,000 throughout: from that block on, `atZip2009` is the share that paid the fee in force.",
  "Transparent inputs count 150 bytes per action, as ZIP 317 says for blocks before 3,685,000 (NU8). Later blocks, where it says 160, are not measured yet.",
] as const;

/** One kind's transactions in a period, against the convention. Unmeasured sits beside, never in. */
export interface FeeConventionCounts {
  atConvention: number;
  /** Every measured fee under 5,000 × P, the zero and the 1,000-per-action ones included. */
  belowConvention: number;
  aboveConvention: number;
  unmeasured: number;
}

/** A period's counts per kind; `shielded` is fully shielded. */
export interface FeeConventionPoint {
  timestamp: number;
  transparent: FeeConventionCounts;
  mixed: FeeConventionCounts;
  shielded: FeeConventionCounts;
  /**
   * Days of a month left out because they were last computed before they ended: the month is
   * short by them until they are recomputed. Absent from a daily point and from an older API.
   */
  daysPending?: number;
}

/** Every month, and the trailing complete days, as the chart reads them. */
export interface FeeConventionSeries {
  months: FeeConventionPoint[];
  days: FeeConventionPoint[];
}

export const FEE_CONVENTION_KINDS = ["transparent", "mixed", "shielded"] as const;

/** The share of a kind's measured transactions that paid exactly the convention, or null. */
export function atConventionPct(c: FeeConventionCounts): number | null {
  const measured = c.atConvention + c.belowConvention + c.aboveConvention;
  return measured === 0 ? null : (100 * c.atConvention) / measured;
}
