import type { Transaction } from "./transaction";

/**
 * Bonsai's signing budgets (ZIP 274, draft): how many signatures one post-quantum key may make
 * before its security starts to fall. A regular key (hardware wallets, phones) builds part of the
 * structure; a high-volume key (exchanges, pools) all of it. This explorer does not read input
 * scripts, so it does not say which kind a given key is.
 */
export const BONSAI_SIGNING_BUDGET = { regular: 2 ** 21, highVolume: 2 ** 28 } as const;

/**
 * Spends on chain, as a percentage of a regular key's budget: the smaller of the two, since this
 * explorer does not read which kind of key signed. Each spend carries at least one signature, and a
 * wallet may sign transactions never mined, so this is a floor on what the key has used.
 */
export function signingBudgetUsedPct(spendCount: number): number {
  return (spendCount / BONSAI_SIGNING_BUDGET.regular) * 100;
}

/**
 * Post-quantum transparent coins (ZIP 273, NU8) across the chain, as of `height`: what sits in
 * them now, in how many unspent outputs, at how many addresses, and how many addresses have ever
 * been paid. Read from the chain index, so `height` is the index's tip.
 */
export interface PostQuantumSummary {
  height: number;
  /** ZEC in unspent post-quantum outputs: public, and spendable only with a Bonsai signature. */
  unspentZat: number;
  unspentOutputs: number;
  /** Addresses (locks) holding a balance now. */
  fundedAddresses: number;
  /** Addresses (locks) ever paid. */
  addressesEverPaid: number;
  /** Spends of post-quantum outputs, each carrying post-quantum signatures. */
  spends: number;
}

/** Whether a transaction has a post-quantum (ZIP 273) input or output. */
export function usesPostQuantum(tx: Transaction): boolean {
  return (
    tx.transparentInputs.some((i) => i.pqLock !== undefined) ||
    tx.transparentOutputs.some((o) => o.pqLock !== undefined)
  );
}
