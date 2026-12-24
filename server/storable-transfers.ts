import type { CrossChainTransfer } from "@/domain";

/** Zcash's genesis block. No transfer involving ZEC is older. */
const ZCASH_LAUNCH_SEC = 1_477_641_360;
/** How far ahead of our clock a venue's may run. */
const MAX_CLOCK_SKEW_SEC = 86_400;

/**
 * The transfers a batch can store: one per id, dated between Zcash's launch and now. A venue
 * chooses both. Two rows with one id make Postgres refuse the whole statement, and every chart fills
 * the months up to the latest date, so one impossible date would cost every reader.
 */
export function storableTransfers(
  transfers: readonly CrossChainTransfer[],
  nowSec: number,
): CrossChainTransfer[] {
  const byId = new Map<string, CrossChainTransfer>();
  for (const t of transfers) {
    if (!Number.isSafeInteger(t.timestamp)) continue;
    if (t.timestamp < ZCASH_LAUNCH_SEC || t.timestamp > nowSec + MAX_CLOCK_SKEW_SEC) continue;
    if (!byId.has(t.id)) byId.set(t.id, t);
  }
  return [...byId.values()];
}
