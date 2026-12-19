import type { PqInputSpend } from "./pq-spend";

/**
 * A transparent input. `pqLock` marks a post-quantum one (NU8): it spent an output locked to a
 * commitment rather than a key hash. Its `address` is that lock's canonical `tu` address (ZIP 273,
 * `postQuantumAddress`), derived where the transaction is read since the chain stores only the
 * lock; `""` when it could not be. Absent on every legacy input, and on wire data from an API that
 * predates NU8.
 */
export interface TransparentInput {
  address: string;
  valueZat: number;
  pqLock?: string;
}

/**
 * A transparent output. A post-quantum output (NU8) carries its 32-byte lock commitment in
 * `pqLock` and its canonical `tu` address in `address`, as an input does: public, and counted as
 * transparent value.
 */
export interface TransparentOutput {
  address: string;
  valueZat: number;
  pqLock?: string;
}

/** Zatoshi per ZEC. Every amount in `domain/` is an integer in zatoshi; convert only here. */
export const ZATS_PER_ZEC = 100_000_000;

export interface SproutBundle {
  joinSplits: number;
}

export interface SaplingBundle {
  spends: number;
  outputs: number;
  /** Public net flow: > 0 means ZEC entering the pool, < 0 leaving it. */
  valueBalanceZat: number;
}

export interface OrchardBundle {
  actions: number;
  /** Public net flow: > 0 means ZEC entering the pool, < 0 leaving it. */
  valueBalanceZat: number;
}

/**
 * Ironwood (NU6.3), the fourth shielded pool, activated on mainnet at height 3,428,143.
 *
 * Structurally an Orchard bundle but a distinct type: it is a separate pool with its own value
 * balance, and Orchard value migrates into it. A shared type would make it easy to read
 * migrated value as a fee.
 */
export interface IronwoodBundle {
  actions: number;
  /** Public net flow: > 0 means ZEC entering the pool, < 0 leaving it. */
  valueBalanceZat: number;
}

export interface Transaction {
  txid: string;
  /** Height of the block containing this tx; null while it is still in the mempool. */
  blockHeight: number | null;
  /** Hash of the containing block; null while it is still in the mempool. */
  blockHash: string | null;
  timestamp: number;
  isCoinbase: boolean;
  version: number;
  sizeBytes: number;
  /**
   * `nLockTime` as the chain states it; 0 means no lock.
   *
   * Null on index-served list paths, which do not store it: null means "not carried in this
   * view", never "does not exist". The detail page always has it.
   */
  lockTime: number | null;
  expiryHeight: number | null;
  /**
   * The full serialised transaction, hex. Carried only on the single-transaction path (it is
   * often 9 KB+); null elsewhere means "not carried in this view", never "does not exist".
   */
  rawHex: string | null;
  /** null when unknown (never render as 0). */
  feeZat: number | null;
  bindingSigValid: boolean | null;
  transparentInputs: TransparentInput[];
  transparentOutputs: TransparentOutput[];
  sprout: SproutBundle | null;
  sapling: SaplingBundle | null;
  orchard: OrchardBundle | null;
  /**
   * Null for a transaction that does not touch Ironwood and for any transaction mined before
   * NU6.3, where the field does not exist. Both mean nothing moved through Ironwood.
   */
  ironwood: IronwoodBundle | null;
  /**
   * What each post-quantum input's script shows (ZIP 273), on the single-transaction path only.
   * Absent where it is not read (list paths, a transaction with no post-quantum input, an API
   * older than the field); null when it could not be read.
   */
  pqSpends?: PqInputSpend[] | null;
}
