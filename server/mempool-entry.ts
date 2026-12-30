import { entryFeeZat } from "./chain-stats";
import type { RpcMempoolEntry } from "./node-rpc";

/**
 * What one verbose mempool entry states, read the same way by the recorder and by the pending
 * list. A field the node left out, or gave as 0 where 0 cannot be a measurement, is null.
 */
export function mempoolEntryFacts(entry: RpcMempoolEntry) {
  return {
    /** When our node accepted it, unix seconds. */
    seenAt: positiveInt(entry.time),
    /** Our node's tip when it accepted it. */
    entryHeight: positiveInt(entry.height),
    sizeBytes: positiveInt(entry.size),
    /** A stated 0 is a fee of 0; a missing one is unknown. */
    feeZat: entryFeeZat(entry),
  };
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : null;
}
