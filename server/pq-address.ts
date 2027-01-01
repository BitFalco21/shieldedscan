import {
  classifyZcashAddress,
  decodeUnifiedAddress,
  type PostQuantumAddress,
  type PostQuantumSummary,
} from "@/domain";
import type { ChainIndexStore } from "./chain-index-store";
import { Cached } from "./cached";
import { CHAIN_NETWORK } from "./chain-network";

/** ZIP 273's scheme byte for Bonsai, the one post-quantum scheme NU8 activates and we index. */
const BONSAI_SCHEME = 1;

/**
 * The most rows one post-quantum address may have before its totals are refused rather than
 * summed. Every row is an index read on `tx_transparent_io_pq_lock_idx`; the cap keeps one keyless
 * request bounded however busy an address becomes.
 */
export const PQ_ADDRESS_MAX_ROWS = 100_000;

/** Said beside any figure of a post-quantum address that also has a shielded receiver. */
export const PQ_WITH_SHIELDED_NOTE =
  "This address also has a shielded receiver, whose payments are private: the figures here are its post-quantum receiver's only, never the whole address's.";

/** An address with more rows than one read may total: refused in words, never summed in part. */
export class PqAddressTooLargeError extends Error {
  constructor() {
    super(
      `this post-quantum address has more than ${PQ_ADDRESS_MAX_ROWS.toLocaleString("en-US")} entries, more than one read totals; its transactions are still served`,
    );
    this.name = "PqAddressTooLargeError";
  }
}

/**
 * The post-quantum lock a `tu` address pays, or null when it carries no post-quantum receiver, is
 * for the other network, or names a scheme other than Bonsai. The lock alone is what the index
 * stores and it commits to no network or scheme, so both are checked here: otherwise a `tutest`
 * address, or a forged scheme, would be answered with this chain's coins for that lock.
 */
export function pqLockOf(address: string): string | null {
  const decoded = decodeUnifiedAddress(address);
  if (decoded === null || decoded.network !== CHAIN_NETWORK) return null;
  const receiver = decoded.receivers.find((r) => r.kind === "post-quantum");
  return receiver?.kind === "post-quantum" && receiver.scheme === BONSAI_SCHEME
    ? receiver.lock
    : null;
}

/**
 * A post-quantum address whose coins this index does not hold: another network's, or another
 * scheme's. Read by its text it matches no row, which would answer zero for a real address.
 */
export function unindexedPq(address: string): boolean {
  return classifyZcashAddress(address) === "post-quantum" && pqLockOf(address) === null;
}

/**
 * A post-quantum address's public standing, read from the chain index as of its tip.
 *
 * Undefined when the string is no post-quantum address. Throws when the index is empty or the
 * address has more rows than one read may walk: an outage, never zero. An address with no rows is
 * an answer (never paid, as of the tip), since its lock appears in no output we hold.
 */
export async function loadPqAddress(
  index: ChainIndexStore,
  address: string,
): Promise<PostQuantumAddress | undefined> {
  const lock = pqLockOf(address);
  if (lock === null) return undefined;
  const summary = await index.pqLockSummary(lock, PQ_ADDRESS_MAX_ROWS);
  if (summary === null) throw new PqAddressTooLargeError();
  if (summary.tip === null) throw new Error("the chain index holds no blocks");
  return {
    kind: "post-quantum",
    address: address.toLowerCase(),
    lock,
    balanceZat: summary.receivedZat - summary.sentZat,
    totalReceivedZat: summary.receivedZat,
    totalSentZat: summary.sentZat,
    txCount: summary.txCount,
    spendCount: summary.spendCount,
    firstSeen: summary.first,
    lastSeen: summary.last,
  };
}

/**
 * One cached summary per index store. The read totals every post-quantum row ever written, so on
 * the keyless routes it is held a minute and shared by concurrent callers, whatever the traffic;
 * the figure names its own block, so a minute-old answer states nothing false.
 */
const summaries = new WeakMap<ChainIndexStore, Cached<PostQuantumSummary>>();

/** Post-quantum coins across the chain, as of the index's tip. Throws on an empty index. */
export async function loadPostQuantumSummary(index: ChainIndexStore): Promise<PostQuantumSummary> {
  let cached = summaries.get(index);
  if (!cached) {
    cached = new Cached<PostQuantumSummary>(60_000, { staleMs: 5 * 60_000 });
    summaries.set(index, cached);
  }
  return cached.get(async () => {
    const summary = await index.postQuantumSummary();
    if (summary === null) throw new Error("the chain index holds no blocks");
    return summary;
  });
}
