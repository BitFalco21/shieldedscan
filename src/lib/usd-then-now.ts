import { utcDayFromSeconds } from "@/domain/time";
import { feeUsdAtDay, formatZatUsd, isUtcToday } from "@/lib/format";

/**
 * The rules behind the "then / now" dollar toggle, kept in one place for the per-value chip and
 * the column chip.
 *
 * "Then" is the figure the page always printed: a public amount at its own day's ZEC price, or a
 * venue's figure at a swap. "Now" is the same ZEC amount at today's tracked price. Both are
 * formatted by the caller with the same formatter, so comparing the strings asks whether flipping
 * would change anything a reader can see.
 */

/** What "now" means, on a single value and on a column. Worded to be true in either state. */
export const NOW_BASIS = "today's value of this amount";
export const COLUMN_NOW_BASIS = "today's value of each fee";

/** The "then" basis of a list column: each row is priced on its own day. */
export const COLUMN_THEN_BASIS = "ZEC price on each row's day";

/** The "then" basis of a cross-chain leg: the venue's own dollar figure, not our price. */
export const SWAP_BASIS = "the venue's figure at the swap";

/**
 * The two bases of the transfer list's chip, which flips each row's Zcash leg wherever it sits.
 * Every other leg keeps the venue's figure: this site tracks ZEC's price and no other asset's.
 */
export const LIST_SWAP_BASIS = "the venue's figure at each swap";
export const LIST_ZCASH_NOW_BASIS = "today's value of each Zcash-side amount";

/** One figure's two forms, formatted alike: `[then, now]`, either null when absent. */
export type UsdPair = readonly [then: string | null, now: string | null];

/**
 * Whether flipping a figure would change it. False when either side is missing (no stored price
 * for that day, or no live price) and when both print the same, as a figure from today does.
 */
export function usdFlipChanges(then: string | null, now: string | null): boolean {
  return then !== null && now !== null && then !== now;
}

/**
 * The figure to show. "Now" replaces only a figure that exists and would change: a row with no
 * "then" stays empty rather than gaining a dollar amount the page never showed.
 */
export function usdShown(then: string | null, now: string | null, showNow: boolean): string | null {
  return showNow && usdFlipChanges(then, now) ? now : then;
}

/**
 * A list row's amount in dollars at its own day's price and at today's, for a column chip. Null
 * `zat` (a coinbase's fee, a fee that could not be derived) has neither.
 */
export function usdPairAtDay(
  zat: number | null,
  timestamp: number,
  dailyUsd: Record<string, number>,
  priceUsd: number | null,
  nowSeconds: number,
): UsdPair {
  if (zat === null) return [null, null];
  return [
    feeUsdAtDay(zat, timestamp, dailyUsd, priceUsd, nowSeconds),
    priceUsd === null ? null : formatZatUsd(zat, priceUsd),
  ];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The basis of a figure priced at its own day: "ZEC price on 3 Mar 2025", or "today's ZEC price"
 * on the day `usdAtDay` falls back to the live price. Months are spelled from a fixed list: the
 * locale's short forms vary ("Sep" or "Sept").
 */
export function priceBasisLabel(timestamp: number, nowSeconds: number): string {
  if (isUtcToday(timestamp, nowSeconds)) return "today's ZEC price";
  const [year, month, date] = utcDayFromSeconds(timestamp).split("-");
  return `ZEC price on ${Number(date)} ${MONTHS[Number(month) - 1]} ${year}`;
}

/**
 * The button's spoken name: which figure it flips, then both bases with both visible words, so it
 * stays true pressed (showing "now") or not and a voice user can say either word.
 */
export function usdChipLabel(
  subject: string,
  thenWord: string,
  thenBasis: string,
  nowBasis: string,
): string {
  return `${subject} in dollars, now: ${nowBasis}, instead of ${thenWord}: ${thenBasis}`;
}

/**
 * What a component that prices ZEC at one "then" price needs to offer "now": today's price
 * (null when it could not be read) and the words for the "then" basis.
 */
export interface UsdNowPricing {
  priceUsd: number | null;
  thenBasis: string;
}
