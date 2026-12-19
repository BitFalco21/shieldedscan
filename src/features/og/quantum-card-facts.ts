import {
  keyOnChainShareFloorPct,
  keyOnChainSharePct,
  spendSizeMultiple,
  type QuantumChainAnalytics,
} from "@/domain/quantum-chain";
import { formatCount, formatSharePct } from "@/lib/format";
import { MAINNET_SITE_URL } from "@/lib/network";

/** Everything the /quantum share card prints, decided here so the card decides nothing. */
export interface QuantumCardFacts {
  /** "BLOCK 3,693,877 · 19 DEC 2026": the block and day the split was read at. */
  stamp: string;
  /** Rounded down, since the card says "at least". */
  share: string;
  /** Bar widths in percent: key on chain, then the rest of the pool. */
  keyOnChainPct: number;
  restPct: number;
  /** "128.94 ZEC": post-quantum coins in the same split, at the stamp's block. */
  postQuantum: string;
  /** "33× a legacy spend", with its own window, or null when there is no comparison. */
  spend: { multiple: string; window: string } | null;
  host: string;
}

/**
 * The card's facts, or null when there is no stored split: then the page previews as the site's
 * own card, never as a card with a blank where the figure goes. Everything under the stamp comes
 * from the one stored split; the spend comparison is a separate window and prints its own blocks.
 */
export function quantumCardFacts(read: QuantumChainAnalytics): QuantumCardFacts | null {
  const status = read.keyStatus;
  const exact = status === null ? null : keyOnChainSharePct(status);
  const floored = status === null ? null : keyOnChainShareFloorPct(status);
  if (status === null || exact === null || floored === null) return null;
  const day = new Date(status.timestamp * 1000)
    .toLocaleDateString("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric",
    })
    .toUpperCase();
  const cost = read.spendCost;
  const multiple = cost === null ? null : spendSizeMultiple(cost);
  return {
    stamp: `BLOCK ${formatCount(status.height)} · ${day}`,
    share: formatSharePct(floored, 1),
    keyOnChainPct: exact,
    restPct: 100 - exact,
    postQuantum: `${(status.postQuantum.zat / 1e8).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ZEC`,
    spend:
      cost === null || multiple === null || multiple < 2
        ? null
        : {
            multiple: `${formatCount(Math.round(multiple))}× a legacy spend`,
            window: `MEDIAN SIZE, BLOCKS ${formatCount(cost.fromHeight)} TO ${formatCount(cost.toHeight)}`,
          },
    host: `${new URL(MAINNET_SITE_URL).host}/quantum`,
  };
}
