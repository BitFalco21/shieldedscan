import { issuanceOutlook, utcDayFromSeconds, type ChartRange } from "@/domain";
import type { ChartSlug } from "../catalog";
import type { ChartData } from "../chart-data";
import { chartTable } from "../chart-table";

/** The newest day whose issued supply was read, Unix seconds; null when there is only the schedule. */
export function issuedTo(data: ChartData): number | null {
  if (!data.supply || !data.halving) return null;
  return issuanceOutlook(data.supply, data.halving, data.asOf).observed.at(-1)?.at ?? null;
}

/**
 * Whether a chart may be saved as an image: not where its series could not be read, nor where the
 * read has no time, since nothing could then say whether the last period had ended.
 *
 * Apart from the words themselves, which bring the whole catalogue and load with the image.
 */
export function hasImage(slug: ChartSlug, data: ChartData, range: ChartRange): boolean {
  const t = chartTable(slug, data, range);
  if (!t || data.asOf <= 0) return false;
  if (slug === "supply-issuance" && issuedTo(data) === null) return false;
  // The figure says "unavailable" below two measured periods; a list of chains has none.
  return t.rows.filter((r) => r[0] !== null).length >= (t.period === "chain" ? 1 : 2);
}

/** The file's name: the chart, its range and the day it was read. */
export const imageName = (slug: ChartSlug, range: ChartRange, asOf: number) =>
  `shieldedscan-${slug}-${range}-${utcDayFromSeconds(asOf)}`;
