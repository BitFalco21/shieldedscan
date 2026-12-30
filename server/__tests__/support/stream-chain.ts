import type { ChainBlock } from "../../stream/events";
import type { PendingRow } from "../../stream/pending";
import type { WatchSpan } from "../../stream/watch-span";

/** A chain written as one letter per block, so a fork is a different letter: `chain(100, "aab")`. */
export function chain(from: number, forks: string): ChainBlock[] {
  const hashes = [...forks].map((_, i) => `${from + i}-${forks.slice(0, i + 1).at(-1)!}`);
  return hashes.map((hash, i) => ({
    height: from + i,
    hash,
    prevHash: hashes[i - 1] ?? `${from - 1}-a`,
    timestamp: 1_798_000_000 + i * 25,
    txCount: i + 1,
  }));
}

export const pendingRow = (n: number, over: Partial<PendingRow> = {}): PendingRow => ({
  txid: n.toString(16).padStart(64, "0"),
  firstSeen: 1_798_000_000,
  firstPolledAt: 1_798_000_001,
  sizeBytes: 9_200,
  feeZat: 3_000,
  kind: "mixed",
  ...over,
});

export const watchSpan = (over: Partial<WatchSpan> = {}): WatchSpan => ({
  id: 7,
  startedAt: 1_798_000_000,
  lastPollAt: 1_798_000_000,
  closedAt: null,
  polls: 5,
  ...over,
});
