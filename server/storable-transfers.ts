import type { CrossChainTransfer } from "@/domain";

/** Zcash's genesis block. No transfer involving ZEC is older. */
const ZCASH_LAUNCH_SEC = 1_477_641_360;
/** How far ahead of our clock a venue's may run. */
const MAX_CLOCK_SKEW_SEC = 86_400;

/** The shapes every stored row has: our own id prefix with the venue's id, and a chain ticker. */
const TRANSFER_ID = /^[a-z-]{1,24}-[A-Za-z0-9]{1,128}$/;
const CHAIN = /^[A-Z0-9_-]{1,24}$/;

/** A venue's free text without control characters or line breaks, and of a length a page can hold. */
function plain(text: string | null | undefined, max: number): string | null {
  if (text === null || text === undefined) return null;
  const clean = String(text)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "")
    .slice(0, max);
  return clean === "" ? null : clean;
}

/**
 * The transfers a batch can store: one per id, dated between Zcash's launch and now. A venue
 * chooses both. Two rows with one id make Postgres refuse the whole statement, and every chart fills
 * the months up to the latest date, so one impossible date would cost every reader.
 *
 * What a venue wrote reaches links, chart labels and downloads, so it is checked here, once: a row
 * without a usable id, chain or amount is dropped, and its other text is cleaned.
 */
export function storableTransfers(
  transfers: readonly CrossChainTransfer[],
  nowSec: number,
): CrossChainTransfer[] {
  const byId = new Map<string, CrossChainTransfer>();
  let unusable = 0;
  for (const t of transfers) {
    if (!Number.isSafeInteger(t.timestamp)) continue;
    if (t.timestamp < ZCASH_LAUNCH_SEC || t.timestamp > nowSec + MAX_CLOCK_SKEW_SEC) continue;
    if (
      !TRANSFER_ID.test(t.id) ||
      !CHAIN.test(t.counterpartChain) ||
      !Number.isSafeInteger(t.zecAmountZat) ||
      t.zecAmountZat <= 0
    ) {
      unusable += 1;
      continue;
    }
    if (byId.has(t.id)) continue;
    byId.set(t.id, {
      ...t,
      counterpartAsset: plain(t.counterpartAsset, 64) ?? `${t.counterpartChain} asset`,
      counterpartAddress: plain(t.counterpartAddress, 256),
      counterpartTxHash: plain(t.counterpartTxHash, 256),
      counterpartAssetId: plain(t.counterpartAssetId, 512),
      venueDepositAddress: plain(t.venueDepositAddress, 512),
      zcashTxid: plain(t.zcashTxid, 128),
      // Kept when no known form matches, because the destinations page counts those; it only has to
      // be a word that can sit in a link.
      zcashAddress: /^[A-Za-z0-9]{1,1024}$/.test(t.zcashAddress ?? "") ? t.zcashAddress : null,
    });
  }
  // Never silent: a venue that changes its ids would otherwise only show as a falling total.
  if (unusable > 0) console.warn(`cross-chain: ${unusable} transfers dropped, unusable shape`);
  return [...byId.values()];
}
