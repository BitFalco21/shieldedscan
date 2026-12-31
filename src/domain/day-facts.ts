/**
 * What `/v1/analytics/largest`, `/output-types` and `/tx-versions` count, named once: the tables,
 * the public API and the agent read the same lists.
 */

/** What a transaction is ranked by, each a public amount. */
export const LARGEST_MEASURES = ["transparent", "shielding", "unshielding", "migration"] as const;
export type LargestMeasure = (typeof LARGEST_MEASURES)[number];

/** One row of the transparent ranking, as much of it as the site draws. */
export interface LargestTx {
  txid: string;
  zat: number;
  timestamp: number;
}

const minuteText = (ts: number) => `${new Date(ts * 1000).toISOString().slice(0, 16)}Z`;

/** How the API says a day was counted before it was over. */
export const partialDayNote = (day: string, countedThrough: number): string =>
  `${day} is counted only up to ${minuteText(countedThrough)}.`;

const PARTIAL_DAY = /^(\d{4}-\d{2}-\d{2}) is counted only up to (\S+Z)\.$/;
/** The open day is recounted within the hour, so an older count is a lag, not a day under way. */
const OPEN_DAY_LAG_SECONDS = 3 * 3_600;

/**
 * Whether a window up to now is whole but for the day under way. Any note this does not recognise
 * counts as a gap: a ranking over part of a window must not be shown as the window's.
 */
export function onlyTheOpenDayIsPartial(notes: readonly string[], nowSec: number): boolean {
  return notes.every((note) => {
    const match = PARTIAL_DAY.exec(note);
    if (match === null) return false;
    const dayEnd = Date.parse(match[1]!) / 1000 + 86_400;
    const through = Date.parse(match[2]!) / 1000;
    return through >= dayEnd || nowSec - through <= OPEN_DAY_LAG_SECONDS;
  });
}

/** The most transactions one ranking lists. */
export const LARGEST_MAX = 25;

const ZEC = 100_000_000;

/** The amounts counted against, in zatoshi: 0.01 to 5,000,000 ZEC in steps of 1, 2 and 5. */
export const VALUE_EDGES_ZAT: readonly number[] = Array.from(
  { length: 9 },
  (_, i) => i - 2,
).flatMap((power) => [1, 2, 5].map((step) => Math.round(step * 10 ** (power + 2)) * (ZEC / 100)));

/** Transparent output types by the node's own names; any other is counted under `other`. */
export const OUTPUT_TYPES = [
  "pubkeyhash",
  "scripthash",
  "pubkey",
  "multisig",
  "nulldata",
  "pq-bonsai",
  "other",
] as const;
export type OutputType = (typeof OUTPUT_TYPES)[number];
