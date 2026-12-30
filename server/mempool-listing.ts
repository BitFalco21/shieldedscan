import { Cached } from "./cached";
import { entryFeeRateZatPerByte } from "./chain-stats";
import { mempoolEntryFacts } from "./mempool-entry";
import type { MempoolKind } from "./mempool-kind";
import type { RpcMempoolEntry } from "./node-rpc";

/**
 * Our node's mempool as one sorted list, read once for every caller: a listing is the same few
 * hundred kilobytes whoever asks, so callers share it for five seconds and a crowd costs one call.
 */

/** Close to the recorder's own poll, and what the route's cache class already allows. */
export const MEMPOOL_SNAPSHOT_TTL_MS = 5_000;

/** Parents listed per transaction; the count beside them is always the whole. */
export const MAX_DEPENDS_ON = 10;

const KINDS_LOG_EVERY_MS = 60_000;

export interface PendingTx {
  txid: string;
  seenAt: number | null;
  sizeBytes: number | null;
  feeZat: number | null;
  feeRateZatPerByte: number | null;
  dependsOn: string[] | null;
  dependsOnCount: number | null;
  kind: MempoolKind | null;
}

export interface MempoolSnapshot {
  /** Newest first, then by txid; those the node gave no time for are last. */
  entries: PendingTx[];
  /** When the node answered, unix seconds. */
  asOf: number;
}

export interface MempoolReader {
  snapshot(): Promise<MempoolSnapshot>;
}

export interface MempoolReaderDeps {
  listing: () => Promise<Record<string, RpcMempoolEntry>>;
  /** The kinds the recorder stored. Absent or failing, every kind is unknown and the list stands. */
  kinds?: (txids: readonly string[]) => Promise<ReadonlyMap<string, MempoolKind>>;
  log?: (message: string) => void;
  now?: () => number;
}

const TXID = /^[0-9a-f]{64}$/;
const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A cursor's place in the list. No time sorts as -1, below every real one. */
export interface PendingPlace {
  sortKey: number;
  id: string;
}

export const placeOf = (tx: Pick<PendingTx, "seenAt" | "txid">): PendingPlace => ({
  sortKey: tx.seenAt ?? -1,
  id: tx.txid,
});

/** Newest first, ties by txid descending: compared byte by byte, never by a locale's rules. */
export function comparePlaces(a: PendingPlace, b: PendingPlace): number {
  if (a.sortKey !== b.sortKey) return b.sortKey - a.sortKey;
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
}

function toPendingTx(txid: string, entry: RpcMempoolEntry): Omit<PendingTx, "kind"> {
  const { seenAt, sizeBytes, feeZat } = mempoolEntryFacts(entry);
  const rate = sizeBytes === null ? null : entryFeeRateZatPerByte(entry);
  const depends: unknown = entry.depends;
  const parents =
    Array.isArray(depends) && depends.every((d): d is string => typeof d === "string")
      ? depends
      : null;
  return {
    txid,
    seenAt,
    sizeBytes,
    feeZat,
    // Significant digits, not decimals: a tiny rate must not round to 0.
    feeRateZatPerByte: rate === null ? null : Number(rate.toPrecision(6)),
    dependsOn: parents?.slice(0, MAX_DEPENDS_ON) ?? null,
    dependsOnCount: parents?.length ?? null,
  };
}

/** A malformed answer throws: read as "nothing pending", it would be a wrong statement. */
function readListing(listing: unknown): Omit<PendingTx, "kind">[] {
  if (!isObject(listing)) throw new Error("the node's mempool listing is not an object");
  return Object.entries(listing)
    .map(([txid, entry]) => {
      if (!TXID.test(txid) || !isObject(entry)) {
        throw new Error("the node's mempool listing holds an entry we cannot read");
      }
      return toPendingTx(txid, entry);
    })
    .sort((a, b) => comparePlaces(placeOf(a), placeOf(b)));
}

export function createMempoolReader(deps: MempoolReaderDeps): MempoolReader {
  const memo = new Cached<MempoolSnapshot>(MEMPOOL_SNAPSHOT_TTL_MS);
  const now = deps.now ?? Date.now;
  let loggedAt = -Infinity;

  async function kindsOf(txids: readonly string[]): Promise<ReadonlyMap<string, MempoolKind>> {
    if (!deps.kinds || txids.length === 0) return new Map();
    try {
      return await deps.kinds(txids);
    } catch (error) {
      if (now() - loggedAt >= KINDS_LOG_EVERY_MS) {
        loggedAt = now();
        const reason = error instanceof Error ? error.message : String(error);
        deps.log?.(`pending list: kinds could not be read, stated as unknown: ${reason}`);
      }
      return new Map();
    }
  }

  async function load(): Promise<MempoolSnapshot> {
    const listed = readListing(await deps.listing());
    const asOf = Math.floor(now() / 1000);
    const kinds = await kindsOf(listed.map((tx) => tx.txid));
    return { entries: listed.map((tx) => ({ ...tx, kind: kinds.get(tx.txid) ?? null })), asOf };
  }

  return { snapshot: () => memo.get(load) };
}
