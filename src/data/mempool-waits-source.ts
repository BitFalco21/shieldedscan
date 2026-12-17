import {
  MEMPOOL_FEE_TIERS,
  MEMPOOL_WAIT_KINDS,
  type MempoolArrivals,
  type MempoolWaitGroup,
  type MempoolWaits,
} from "@/domain";
import { isFiniteNumber, isFiniteOrNull } from "@/lib/finite";
import { createStaleMemo } from "@/lib/stale-memo";

/**
 * The last seven days of mempool waits, for the line on /mempool. Memoised in module scope: the
 * page is `force-no-store`, where Next's own caches decline, and the figures move once a day, so a
 * view must not cost another request. An old value served through an outage names its own window,
 * and the page drops it once that is no longer the last seven days.
 */
const memo = createStaleMemo<MempoolWaits>({ ttlMs: 10 * 60_000, failureCooldownMs: 60_000 });

export function memoisedMempoolWaits(load: () => Promise<unknown>): Promise<MempoolWaits> {
  return memo.get(async () => {
    const body = await load();
    if (!isMempoolWaits(body)) {
      throw new Error("chain API returned an unrecognised mempool waits shape");
    }
    return body;
  });
}

/** Test seam: the memo is module state, and a test that shares it with another is not one. */
export function resetMempoolWaitsMemo(): void {
  memo.reset();
}

const isCount = (v: unknown): boolean => isFiniteNumber(v) && (v as number) >= 0;
const isDay = (v: unknown): boolean => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

const isGroup = (g: Partial<MempoolWaitGroup> | undefined): boolean =>
  g !== undefined &&
  isCount(g.transactions) &&
  isFiniteOrNull(g.p10Seconds) &&
  isFiniteOrNull(g.medianSeconds) &&
  isFiniteOrNull(g.p90Seconds) &&
  isFiniteOrNull(g.p99Seconds) &&
  isCount(g.nextBlock) &&
  isCount(g.withinTwoBlocks);

const isArrivals = (a: Partial<MempoolArrivals> | undefined): boolean =>
  a !== undefined && isCount(a.seen) && isCount(a.leftUnmined) && isCount(a.stillHeld);

/** A version-skew tripwire against our own API, like every guard here. */
export function isMempoolWaits(value: unknown): value is MempoolWaits {
  if (typeof value !== "object" || value === null) return false;
  const w = value as Partial<MempoolWaits>;
  return (
    isDay(w.from) &&
    isDay(w.to) &&
    w.from! < w.to! &&
    isCount(w.daysFinal) &&
    isGroup(w.overall) &&
    isArrivals(w.arrivals) &&
    MEMPOOL_FEE_TIERS.every(
      (t) => isGroup(w.byFeeTier?.[t]) && isArrivals(w.arrivalsByFeeTier?.[t]),
    ) &&
    MEMPOOL_WAIT_KINDS.every((k) => isGroup(w.byKind?.[k]))
  );
}
