/**
 * A transaction held by a zero-indexer hub before it is published.
 *
 * Shielded Labs' zero-indexer routes Sapling and Orchard migrations from light wallets to a hub,
 * which holds them and publishes them in one shuffled batch every 60 blocks. While a transaction
 * waits there it is in no node's mempool, so an explorer has no record of it. The hub answers
 * anyone who asks whether it holds a txid; this is that answer, asked by our server only after
 * our own index and node have no such transaction.
 *
 * Protocol (github.com/ShieldedLabs/zero-indexer, `hub/src/server.rs`, `hub/src/batcher.rs`):
 * `POST /transaction` with the txid's 32 bytes in internal (reversed) order. `200` with
 * `x-tx-height: 0` and an empty body: queued. `200` with bytes: the hub's own indexer has it.
 * `404` with the body `transaction not found`: unknown. Anything else: no answer.
 */

/**
 * What the hub said about a txid.
 *
 * - `found`: this explorer has it now (it arrived between our first read and this one): no hub was
 *   asked.
 * - `queued`: the hub holds it and will publish it in its next batch.
 * - `published`: it is out of the queue: the hub's own indexer has it, this explorer not yet.
 * - `unknown`: the hub does not hold it.
 * - `unavailable`: the hub could not be asked just now (busy, down, over our own budget).
 * - `off`: this deployment asks no hub.
 */
export type HubQueueState = "found" | "queued" | "published" | "unknown" | "unavailable" | "off";

export const HUB_QUEUE_STATES: readonly HubQueueState[] = [
  "found",
  "queued",
  "published",
  "unknown",
  "unavailable",
  "off",
];

export interface HubQueueStatus {
  /** The txid asked about, lowercase: an echo, so an answer about another id is refused. */
  txid: string;
  state: HubQueueState;
  /**
   * The next batch height, an ESTIMATE: the hub flushes at the first multiple of 60 its own tip
   * reaches after a short holdoff, and its tip is not ours. Null unless `state` is `queued`.
   */
  nextFlushHeight: number | null;
  /** `nextFlushHeight` minus our tip. Null unless `state` is `queued`. */
  blocksToFlush: number | null;
  /** Our node's tip when this was answered; null if it could not be read. */
  tipHeight: number | null;
  /** Unix seconds when the hub's answer was read (or this answer made, for `off`). */
  checkedAt: number;
}

/** The hub's batch interval, `FLUSH_INTERVAL_BLOCKS` in `hub/src/batcher.rs`. */
export const HUB_FLUSH_INTERVAL_BLOCKS = 60;

/** The first batch height above `tip`: the next multiple of the flush interval. */
export function nextHubFlushHeight(tip: number): number {
  return (Math.floor(tip / HUB_FLUSH_INTERVAL_BLOCKS) + 1) * HUB_FLUSH_INTERVAL_BLOCKS;
}

/** A displayed txid, the only shape ever sent to a hub. */
export const TXID_HEX = /^[0-9a-f]{64}$/i;

/** Whether a value is a `HubQueueStatus`, the adapter's version-skew tripwire. */
export function isHubQueueStatus(value: unknown): value is HubQueueStatus {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const nullableInt = (x: unknown) =>
    x === null || (typeof x === "number" && Number.isSafeInteger(x));
  return (
    typeof v.txid === "string" &&
    HUB_QUEUE_STATES.includes(v.state as HubQueueState) &&
    nullableInt(v.nextFlushHeight) &&
    nullableInt(v.blocksToFlush) &&
    nullableInt(v.tipHeight) &&
    typeof v.checkedAt === "number" &&
    // A batch estimate travels only with the state it describes.
    (v.state === "queued" || (v.nextFlushHeight === null && v.blocksToFlush === null))
  );
}
