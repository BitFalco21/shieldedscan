import {
  chartSeries,
  plottableSeries,
  tableCaveats,
  tableDays,
  tableTitle,
  type PlotSeriesSpec,
  type PlottedChart,
  type ShownTable,
  type TableRange,
  type TxCard,
} from "@/domain";
import { chartBySlug } from "@/features/charts/catalog";
import { capitalise, formatCount, formatDateLong, formatZec, monthLong } from "@/lib/format";
import { siteLabel } from "@/lib/site";
import { chartLinks } from "../chart-view";
import { tablePage } from "../table-view";

/**
 * The words on the images of Zeno's charts, tables and cards. All of them come from the figures and
 * the site's own sentences: nothing Zeno wrote is on an image, which cannot be corrected once sent.
 */
export interface SheetWords {
  title: string;
  sub: string;
  note: string;
  page: string;
}

/** At most this many lines in a table's image, the added-up ones included. */
export const SHEET_ROWS = 10;

/** An image is read long after: "today so far" and "still running" would be false by then. */
const notEnded = (period: string) => `The last ${period} had not ended.`;

const GRAIN = { day: "daily", week: "weekly", month: "monthly" } as const;

/** Chart pages that plot something else than the series they are linked from: no name for a set. */
const OTHER_MEASURE: ReadonlySet<string | null> = new Set(["shielded-share", "crosschain-volume"]);

/** The chart page whose words hold for a series. A shielded coinbase is no measure of miners' size. */
const pageOf = (spec: PlotSeriesSpec): string | null =>
  spec.family === "mining" && spec.metric === "shielded-coinbase-share"
    ? null
    : plottableSeries(spec).chartSlug;

export function chartWords(chart: PlottedChart): SheetWords {
  const series = chartSeries(chart);
  const pages = chart.series.map((s) => pageOf(s.spec));
  const slugs = [...new Set(pages)];
  // A page's caveat is true of its own lines only, so beside another page's it names them.
  const notes = slugs.flatMap((slug) => {
    const note = slug === null ? null : (chartBySlug(slug)?.image.note ?? null);
    if (note === null) return [];
    const lines = series.filter((_, i) => pages[i] === slug).map((s) => s.label);
    return slugs.length === 1 ? [note] : [`${lines.join(", ")}: ${note}`];
  });
  const balances = series.every(
    (s) => s.axis === "zec-balance" && s.ink !== undefined && "pool" in s.ink,
  );
  const shared =
    slugs.length === 1 && !OTHER_MEASURE.has(slugs[0]!)
      ? chartBySlug(slugs[0]!)?.title
      : balances
        ? "Shielded pool balances"
        : undefined;
  const short = new Set(chart.series.flatMap((s) => s.floors)).size;
  const day = chart.grain === "month" ? monthLong : formatDateLong;
  const from = day(chart.timestamps[0]!);
  const to = day(chart.timestamps.at(-1)!);
  const links = chartLinks(chart);
  return {
    title:
      series.length === 1 ? series[0]!.label : (shared ?? series.map((s) => s.label).join(", ")),
    sub: `${capitalise(GRAIN[chart.grain])}${chart.scale === "log" ? ", log scale" : ""} · ${chart.grain === "week" ? "weeks of " : ""}${from === to ? from : `${from} to ${to}`}`,
    note: [
      ...notes,
      ...(chart.partialLast ? [notEnded(chart.grain)] : []),
      ...(short === 0
        ? []
        : [
            `${formatCount(short)} ${chart.grain}${short === 1 ? " is a minimum" : "s are minimums"}: some blocks' fees could not be read.`,
          ]),
    ].join(" "),
    page: `${siteLabel}${links.length === 1 ? links[0]!.label : "/charts"}`,
  };
}

const RANGE_WORDS: Readonly<Record<TableRange, string>> = {
  "7d": "last 7 days",
  "30d": "last 30 days",
  "90d": "last 90 days",
  "1y": "last year",
  all: "all of history",
};

/** The rows an image has room for. The largest transactions are cut short; a tie at the cut is said. */
export function sheetTable(t: ShownTable): ShownTable {
  if (t.kind !== "largest-transactions" || t.rows.length <= SHEET_ROWS) return t;
  const rows = t.rows.slice(0, SHEET_ROWS);
  return { ...t, rows, tiedAtEnd: t.rows[SHEET_ROWS]!.zat === rows.at(-1)!.zat };
}

export function tableWords(t: ShownTable): SheetWords {
  const everyPool = t.kind === "mining-pools" && t.request.only === null;
  return {
    title: everyPool ? `Who mined Zcash, ${RANGE_WORDS[t.request.range]}` : tableTitle(t),
    sub: `${capitalise(tableDays(t, true))}${t.kind === "mining-pools" ? ` · ${formatCount(t.blocks)} blocks` : ""}`,
    note: tableCaveats(t).join(" "),
    page: `${siteLabel}${tablePage(t)?.label ?? ""}`,
  };
}

/** What a transaction did, with its amount only where one pool and one direction leave no doubt. */
export function txTitle(c: TxCard): string {
  const { from, to, also } = c.pools;
  const alone = from.length + to.length === 1 && also.length === 0;
  // Into the pool, or out of it: a shielding that left the pool smaller shielded nothing.
  const into = to[0]?.zat;
  const out = from[0]?.zat;
  if (alone && c.label === "SHIELDING" && typeof into === "number") {
    return `${formatZec(into)} shielded`;
  }
  if (alone && c.label === "UNSHIELDING" && typeof out === "number") {
    return `${formatZec(out)} unshielded`;
  }
  return c.label === "SHIELDED"
    ? "Fully shielded transaction"
    : `${capitalise(c.label.toLowerCase())} transaction`;
}
