import type { UpgradeNetwork } from "./network-upgrade";
import type { PoolName } from "./pool";

/**
 * ZIP 317 logical actions: the unit a transaction's conventional fee is priced in.
 *
 *   logicalActions = max(ceil(txInBytes / 150), ceil(txOutBytes / 34))
 *                  + 2 × sproutJoinSplits + max(saplingSpends, saplingOutputs)
 *                  + orchardActions + ironwoodActions
 *   conventionalFee = marginalFee × max(2, logicalActions)
 *
 * Plain scalar terms, the `feeFromTermsZat` pattern: whatever source supplies them (an RPC body,
 * an index row), the formula exists once. Ironwood actions count as logical actions: the captured
 * Orchard → Ironwood migrations in block 3,428,150 paid exactly 5,000 × (Orchard + Ironwood
 * actions).
 */
export interface Zip317Terms {
  /** Serialised size of every transparent input: outpoint, script length, script, sequence. */
  transparentInputBytes: number;
  /** Serialised size of every transparent output: value, script length, script. */
  transparentOutputBytes: number;
  sproutJoinSplits: number;
  saplingSpends: number;
  saplingOutputs: number;
  orchardActions: number;
  ironwoodActions: number;
}

/**
 * Which terms each shielded pool contributes. A `Record<PoolName, …>`, so a new pool fails to
 * compile here until it is a term of the formula: a missing pool would price its actions at zero.
 */
export const ZIP317_POOL_TERMS: Readonly<Record<PoolName, readonly (keyof Zip317Terms)[]>> = {
  ironwood: ["ironwoodActions"],
  orchard: ["orchardActions"],
  sapling: ["saplingSpends", "saplingOutputs"],
  sprout: ["sproutJoinSplits"],
};

/** ZIP 317's marginal fee per logical action before `ZIP2009_HEIGHT`. */
export const ZIP317_MARGINAL_FEE_ZAT = 5_000;

/** The fewest logical actions a fee is charged for (ZIP 317's grace actions). */
export const ZIP317_GRACE_ACTIONS = 2;

/**
 * The marginal fee from `ZIP2009_HEIGHT` on: ZIP 2009 (ZIP 317 Revision 2), Active when read on
 * 2027-01-02, and what our nodes answered `getstandardfee` with that day on both networks.
 */
export const ZIP2009_MARGINAL_FEE_ZAT = 1_000;

/** ZIP 2009's FEE_REDUCTION_HEIGHT: the first block its fee applies to. */
export const ZIP2009_HEIGHT: Readonly<Record<UpgradeNetwork, number>> = {
  mainnet: 3_590_000,
  testnet: 4_465_026,
};

export const ZIP317_INPUT_BYTES_PER_ACTION = 150;
export const ZIP317_OUTPUT_BYTES_PER_ACTION = 34;

/** Bytes a Bitcoin-style CompactSize length prefix takes for `n`. */
export function compactSizeBytes(n: number): number {
  if (n < 253) return 1;
  if (n <= 0xffff) return 3;
  if (n <= 0xffff_ffff) return 5;
  return 9;
}

/** One transparent input's serialised size, from its scriptSig length. */
export function transparentInputBytes(scriptSigBytes: number): number {
  return 36 + compactSizeBytes(scriptSigBytes) + scriptSigBytes + 4;
}

/** One transparent output's serialised size, from its scriptPubKey length. */
export function transparentOutputBytes(scriptPubKeyBytes: number): number {
  return 8 + compactSizeBytes(scriptPubKeyBytes) + scriptPubKeyBytes;
}

export function zip317LogicalActions(t: Zip317Terms): number {
  return (
    Math.max(
      Math.ceil(t.transparentInputBytes / ZIP317_INPUT_BYTES_PER_ACTION),
      Math.ceil(t.transparentOutputBytes / ZIP317_OUTPUT_BYTES_PER_ACTION),
    ) +
    2 * t.sproutJoinSplits +
    Math.max(t.saplingSpends, t.saplingOutputs) +
    t.orchardActions +
    t.ironwoodActions
  );
}

/** The conventional fee for a number of logical actions at a marginal fee. */
export function zip317ConventionalFeeZat(
  logicalActions: number,
  marginalFeeZat: number = ZIP317_MARGINAL_FEE_ZAT,
): number {
  return marginalFeeZat * Math.max(ZIP317_GRACE_ACTIONS, logicalActions);
}
