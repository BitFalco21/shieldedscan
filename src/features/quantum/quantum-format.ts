import type { QuantumPart } from "@/domain";
import { formatCount } from "@/lib/format";
import { coinTicker } from "@/lib/network";

/**
 * A part's share from its apportioned tenths of a percent, so the shown shares add up to 100.0%.
 * A part that holds something but rounds to no tenth says "<0.1%": "0.0%" beside a visible amount
 * would state it holds nothing.
 */
export function formatPartShare(part: Pick<QuantumPart, "tenths" | "zat">): string {
  if (part.tenths === 0 && part.zat > 0) return "<0.1%";
  return `${(part.tenths / 10).toFixed(1)}%`;
}

/** An apportioned whole-ZEC figure: "4,284,686 ZEC". */
export function formatWholeZec(whole: number): string {
  return `${formatCount(whole)} ${coinTicker}`;
}

/** A UTC day as "28 Jul 2026". */
export function formatDayShort(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * The chart's and the first card's title. Sprout is out of both: it was spendable before NU7, so
 * "spendable shielded value" would be wrong for the chart's earlier closes.
 */
export const SHARE_TITLE = "Ironwood's share of shielded value, Sprout excluded";
