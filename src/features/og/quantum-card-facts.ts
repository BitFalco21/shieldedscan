import {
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
  share: string;
  /** Bar widths in percent: key on chain, then the rest of the pool. */
  keyOnChainPct: number;
  restPct: number;
  /** "128.94 ZEC", or null when the post-quantum read is missing. */
  postQuantum: string | null;
  /** "33× larger", or null when there is no cost yet. */
  spendMultiple: string | null;
  host: string;
}

/**
 * The card's facts, or null when there is no stored split: then the page previews as the site's
 * own card, never as a card with a blank where the figure goes.
 */
export function quantumCardFacts(read: QuantumChainAnalytics): QuantumCardFacts | null {
  const status = read.keyStatus;
  const pct = status === null ? null : keyOnChainSharePct(status);
  if (status === null || pct === null) return null;
  const day = new Date(status.timestamp * 1000)
    .toLocaleDateString("en-GB", {
      timeZone: "UTC",
      day: "numeric",
      month: "short",
      year: "numeric",
    })
    .toUpperCase();
  const multiple = read.spendCost === null ? null : spendSizeMultiple(read.spendCost);
  const pq = read.postQuantum;
  return {
    stamp: `BLOCK ${formatCount(status.height)} · ${day}`,
    share: formatSharePct(pct, 1),
    keyOnChainPct: pct,
    restPct: 100 - pct,
    postQuantum:
      pq === null
        ? null
        : `${(pq.balanceZat / 1e8).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ZEC`,
    spendMultiple:
      multiple === null || multiple < 2 ? null : `${formatCount(Math.round(multiple))}× larger`,
    host: `${new URL(MAINNET_SITE_URL).host}/quantum`,
  };
}
