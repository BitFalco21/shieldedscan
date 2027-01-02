import { chartRangeDays, type ChartRange } from "@/domain";
import { formatCount, formatDateLong, formatUtc, monthLong } from "@/lib/format";
import { chartBySlug, type ChartSlug } from "../catalog";
import type { ChartData } from "../chart-data";
import { chartTable, type ChartTable } from "../chart-table";
import { issuedTo } from "./has-image";

export interface ImageCaption {
  title: string;
  /** What is measured, at which grain, over which days: the ones drawn. */
  sub: string;
  /** Everything the picture would be misread without, and when it was read. */
  note: string;
}

const GRAIN = { hour: "hourly", day: "daily", week: "weekly", month: "monthly" } as const;
type Grain = keyof typeof GRAIN;

/** The moment a period ends, Unix seconds. */
function endOf(start: number, grain: Grain): number {
  if (grain === "month") {
    const d = new Date(start * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1) / 1000;
  }
  return start + { hour: 3_600, day: 86_400, week: 7 * 86_400 }[grain];
}

const span = (from: string, to: string) => (from === to ? from : `${from} to ${to}`);

/** The days drawn. A projection's are not days we measured, so they are said apart. */
function daysOf(slug: ChartSlug, data: ChartData, range: ChartRange, t: ChartTable): string {
  if (slug === "supply-issuance") {
    return `daily · issued to ${formatDateLong(issuedTo(data)!)}`;
  }
  if (t.period === "chain") {
    const w = data.destinationWindows!.windows.find((x) => x.days === chartRangeDays(range))!;
    const to = formatDateLong(data.destinationWindows!.asOf);
    return w.fromTimestamp === null ? `up to ${to}` : span(formatDateLong(w.fromTimestamp), to);
  }
  const name = t.period === "month" ? monthLong : formatDateLong;
  return `${GRAIN[t.period]} · ${t.period === "week" ? "weeks of " : ""}${span(name(t.timestamps[0]!), name(t.timestamps.at(-1)!))}`;
}

const column = (t: ChartTable, name: string) => {
  const i = t.columns.indexOf(name);
  return t.rows.map((r) => r[i] ?? 0);
};

/** What the page tells a reader only when they point at a period. */
function gapsOf(slug: ChartSlug, t: ChartTable, running: boolean): string[] {
  const periods = (n: number, one: string, many: string) =>
    n === 0 ? [] : [`${formatCount(n)} ${t.period}${n === 1 ? ` ${one}` : `s ${many}`}.`];
  switch (slug) {
    case "fee-totals": {
      const blocks = column(t, "blocks");
      const short = column(t, "blocks_covered").filter((n, i) => n < blocks[i]!).length;
      return periods(
        short,
        "leaves out blocks whose fees could not be read, so it is a minimum",
        "leave out blocks whose fees could not be read, so they are minimums",
      );
    }
    case "fee-convention":
      return periods(
        column(t, "days_pending").filter((n) => n > 0).length,
        "has days not counted yet",
        "have days not counted yet",
      );
    case "miner-concentration": {
      // A running month is said to be one; any other short month is our own gap.
      const days = column(t, "days_computed").slice(0, running ? -1 : undefined);
      const short = days.filter(
        (n, i) => n < (endOf(t.timestamps[i]!, "month") - t.timestamps[i]!) / 86_400,
      ).length;
      return periods(short, "is counted only in part", "are counted only in part");
    }
    case "pools-to-majority":
      return t.rows.some((r) => r[0] === null)
        ? ["A dashed box is a month with too many unnamed blocks to say."]
        : [];
    default:
      return [];
  }
}

/** The words on a chart's image. Only for a chart `hasImage` allows one. */
export function imageCaption(slug: ChartSlug, data: ChartData, range: ChartRange): ImageCaption {
  const { title, image } = chartBySlug(slug)!;
  const t = chartTable(slug, data, range)!;
  const last = t.timestamps.at(-1);
  const running =
    slug !== "supply-issuance" &&
    t.period !== "chain" &&
    last !== undefined &&
    endOf(last, t.period) > data.asOf;
  return {
    title,
    sub: `${image.measure}, ${daysOf(slug, data, range, t)}`,
    note: [
      ...(image.note === null ? [] : [image.note]),
      ...gapsOf(slug, t, running),
      ...(running && t.period !== "chain" ? [`The last ${t.period} had not ended.`] : []),
      `Read ${formatUtc(data.asOf)}.`,
    ].join(" "),
  };
}
