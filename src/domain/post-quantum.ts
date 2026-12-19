import type { Transaction } from "./transaction";

/**
 * Bonsai's signing budgets (ZIP 274, draft): how many signatures one post-quantum key may make
 * before its security starts to fall. A regular key (hardware wallets, phones) builds part of the
 * structure; a high-volume key (exchanges, pools) all of it. Nothing on chain says which kind a
 * key is, so this explorer measures against the smaller.
 */
export const BONSAI_SIGNING_BUDGET = { regular: 2 ** 21, highVolume: 2 ** 28 } as const;

/**
 * Spends on chain, as a percentage of a regular key's budget: the smaller of the two, since the
 * chain does not say which kind of key signed. A key that signs every spend (`everyKeySigns`) has
 * made at least one signature per spend, and a wallet may sign transactions never mined, so for it
 * this is a floor.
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

/**
 * Which way value moves relative to post-quantum coins: `into` (paid to them, nothing spent from
 * them), `out` (spent from them, none paid back), `within` (both), `mined` (a coinbase paying
 * them). Null when the transaction touches none.
 */
export type PqDirection = "into" | "out" | "within" | "mined";

/** The post-quantum value a transaction spends (`inZat`) and pays (`outZat`). */
export function pqSideTotals(tx: Transaction): { inZat: number; outZat: number } {
  const sum = (sides: readonly { valueZat: number; pqLock?: string }[]) =>
    sides.reduce((total, s) => (s.pqLock === undefined ? total : total + s.valueZat), 0);
  return { inZat: sum(tx.transparentInputs), outZat: sum(tx.transparentOutputs) };
}

export function pqDirection(tx: Transaction): PqDirection | null {
  const spends = tx.transparentInputs.some((i) => i.pqLock !== undefined);
  const pays = tx.transparentOutputs.some((o) => o.pqLock !== undefined);
  if (tx.isCoinbase) return pays ? "mined" : null;
  if (spends && pays) return "within";
  if (spends) return "out";
  return pays ? "into" : null;
}

/**
 * Whether every key of a policy signs every spend (n of n, including the single-key body). Only
 * then is an address's spend count a floor on each key's signatures; under k of n a key may sit
 * out a spend.
 */
export function everyKeySigns(policy: { required: number; keys: readonly string[] }): boolean {
  return policy.required === policy.keys.length;
}
