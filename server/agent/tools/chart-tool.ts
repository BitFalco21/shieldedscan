import {
  absentBefore,
  alignMonths,
  chartCaption,
  chartCaveats,
  closingDays,
  DAY_SECONDS,
  firstNonZero,
  lastPeriodIsPartial,
  MAX_PLOT_POINTS,
  plottableSeries,
  plotWindow,
  resampleDays,
  utcDayFromSeconds,
  type PlotGrain,
  type PlotKind,
  type PlottedChart,
  type PlottedSeries,
  type PlotScale,
  type PlotSeriesSpec,
  type PlotType,
} from "@/domain";
import { formatCount } from "@/lib/format";
import { formatPlotExact, formatPlotQuoted, quotesExactly } from "@/lib/plot-format";
import type { ChartRequest } from "./chart-args";
import type { ChartSourceCache } from "./chart-cache";
import { chartPlan, entriesOf, MIN_MONTHLY_SPAN_DAYS, pagesOf, shortWindow } from "./chart-plan";
import { readPriceHistory } from "./chart-prices";
import type { ChartRefusal } from "./chart-refusal";
import { CHART_SOURCES, type ChartSourceName, type SourceRows } from "./chart-sources";
import { DATA_NOTICE } from "./notes";

/**
 * `make_chart`'s work once its arguments are valid: choose the grain, read each source once (through
 * the shared cache), cut the rows into periods, and hand back the chart with a summary for the model.
 * Every number in the chart is a value read from a source body; nothing from the request reaches a
 * value.
 */

/** Reads one path on one surface; the caller supplies the requesters. */
export type ChartReader = (
  surface: "v1" | "chain",
  path: string,
) => Promise<{ status: number; body: string }>;

export interface ChartOutcome {
  chart: PlottedChart;
  /** What the model reads: the caption, the caveats, and a summary of each series. */
  content: string;
}

/**
 * Same-measure series this far apart in size leave the smaller a flat line on a linear axis: at
 * 1/50 of a desktop plot (~270px) it moves within ~5px. A reader who asked for linear is told why
 * not and given the way out; one who named no scale gets a log axis (`readableScale`).
 */
export const MAX_LINEAR_SPREAD = 50;

/** Sources keyed by a name inside their rows (`keyed` in `chart-sources.ts`). */
const KEYED_SOURCES: ReadonlySet<ChartSourceName> = new Set(["ccInflow", "ccOutflow", "ccVenues"]);

/** "Orchard balance's", "Orchard transactions'". */
const possessive = (label: string) => (label.endsWith("s") ? `${label}'` : `${label}'s`);

interface LabelledSeries {
  spec: PlotSeriesSpec;
  label: string;
  values: readonly (number | null)[];
}

/**
 * The scale of a chart whose reader named none: linear, where a move is as large as it looks, unless
 * one line would lie flat on it and every line can be drawn whole on a log axis. A log axis has no
 * zero, so a measured zero would show as a gap, as an unread period does: then the series are
 * refused together rather than drawn.
 */
export function readableScale(type: PlotType, series: readonly LabelledSeries[]): PlotScale {
  const flat = linearSpreadRefusal({ type, scale: "linear" }, series) !== null;
  const whole = series.every(
    (s) => drawsOnLog(s.values) && s.values.every((v) => v === null || v > 0),
  );
  return flat && type === "line" && whole ? "log" : "linear";
}

/**
 * Why these series cannot share a linear axis, or null when they can: one's peak is more than
 * `MAX_LINEAR_SPREAD` times another's. A log axis is offered only to a reader who asked for linear
 * (`auto` has already tried it), when every series can draw on one, and only for a line, since an
 * area needs a zero to fill to.
 */
export function linearSpreadRefusal(
  req: Pick<ChartRequest, "scale" | "type">,
  series: readonly LabelledSeries[],
): ChartRefusal | null {
  if (req.scale === "log" || series.length < 2) return null;
  const peaks = series.map((s) => ({
    label: s.label,
    peak: Math.max(0, ...s.values.filter((v): v is number => v !== null)),
  }));
  const big = peaks.reduce((a, b) => (b.peak > a.peak ? b : a));
  const small = peaks.reduce((a, b) => (b.peak < a.peak ? b : a));
  if (small.peak * MAX_LINEAR_SPREAD >= big.peak) return null;
  const logWorks =
    req.scale === "linear" && req.type === "line" && series.every((s) => drawsOnLog(s.values));
  const why =
    small.peak === 0
      ? `${small.label} is zero throughout that window`
      : `${possessive(small.label)} highest value is under 1/${MAX_LINEAR_SPREAD} of ${possessive(big.label)}`;
  const specs = series.map((s) => s.spec);
  return {
    reason: "spread",
    message: `${why}, so on one linear axis it draws as a flat line — ${
      logWorks ? "chart again with scale log, or chart them separately" : "chart them separately"
    }`,
    closest: logWorks
      ? [{ series: specs, scale: "log" }]
      : specs.map((spec) => ({ series: [spec] })),
  };
}

/** Whether a series has two neighbouring values above zero: the least a log axis can draw. */
const drawsOnLog = (values: readonly (number | null)[]) =>
  values.some((v, i) => v !== null && v > 0 && (values[i + 1] ?? 0) > 0);

function parse(body: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Each source's rows through the shared cache, fetched once however many series share it. The
 * sources of one chart (three at most) are read side by side, so a slow one costs its own wait
 * and not the sum of all three.
 */
async function readSources(
  names: readonly ChartSourceName[],
  read: ChartReader,
  cache: ChartSourceCache,
  today: number,
): Promise<Map<ChartSourceName, SourceRows | null>> {
  const rows = await Promise.all(
    names.map((name) =>
      cache.get(name, async () => {
        if (name === "prices") return readPriceHistory((path) => read("v1", path), today);
        const spec = CHART_SOURCES[name];
        const res = await read("chain", spec.path);
        return res.status >= 200 && res.status < 300 ? spec.read(parse(res.body), today) : null;
      }),
    ),
  );
  return new Map(names.map((name, i) => [name, rows[i]!]));
}

/** The chart for a valid request, or the refusal the model should pass on instead. */
export async function buildChart(
  req: ChartRequest,
  read: ChartReader,
  nowMs: number,
  cache: ChartSourceCache,
): Promise<ChartOutcome | ChartRefusal> {
  const today = Math.floor(nowMs / 1000 / DAY_SECONDS) * DAY_SECONDS;
  const plan = chartPlan(req, today);
  if ("reason" in plan) return plan;
  const { grain } = plan;
  const entries = entriesOf(req);
  const window = plotWindow(grain, plan.fromDay, req.toDay, today);
  // A series kept per month answers a window of whole months only: a week that straddles two
  // months would come back as those two whole months, which is not what was asked.
  const spanDays = (Math.min(req.toDay, today + DAY_SECONDS) - req.fromDay) / DAY_SECONDS;
  const monthsOnly = entries.some((e) => e.src.daily === undefined);
  if (window.starts.length < 2 || (monthsOnly && spanDays < MIN_MONTHLY_SPAN_DAYS)) {
    return shortWindow(entries, grain, req);
  }
  if (window.starts.length > MAX_PLOT_POINTS) {
    return { reason: "window", message: "that window is too long to plot" };
  }

  const reads = entries.map((e) => {
    const monthly = grain === "month" && e.src.monthly !== undefined;
    return { ...e, from: monthly ? e.src.monthly! : e.src.daily!, monthly };
  });
  const rows = await readSources([...new Set(reads.map((p) => p.from.source))], read, cache, today);

  const series: PlottedSeries[] = [];
  const readTo = new Map<string, (number | null)[]>();
  const notYet: string[] = [];
  for (const { spec, meta, from, monthly } of reads) {
    const read = rows.get(from.source);
    // A source keyed by chain or venue lists only keys that ever moved: one it lacks never did.
    const points =
      read != null && KEYED_SOURCES.has(from.source)
        ? (read[from.field] ?? [])
        : read?.[from.field];
    if (points === undefined) {
      return {
        reason: "unavailable",
        message: `${meta.label} could not be read just now, so no chart was drawn — say so, and give no figure in its place`,
        pages: pagesOf([{ meta }]),
      };
    }
    const resampled = monthly
      ? alignMonths(points, window)
      : resampleDays(points, meta.kind, window);
    const { values, floors, of } = meta.omitLeadingZeros
      ? absentBefore(resampled, window, firstNonZero(points))
      : resampled;
    const measured = values.filter((v): v is number => v !== null);
    // A pool that opened too late to draw a line is left off beside ones that were there, and said so.
    const opened = meta.omitLeadingZeros === true ? firstNonZero(points) : null;
    if (reads.length > 1 && opened !== null && opened >= window.starts.at(-1)!) {
      notYet.push(meta.label);
      continue;
    }
    if (measured.length < 2 || measured.every((v) => v === 0)) {
      // Read, and never above zero in all of history: a true zero, not a gap in our reading.
      const neverAny =
        meta.omitLeadingZeros === true &&
        points.some((p) => p.v === 0) &&
        firstNonZero(points) === null;
      return {
        reason: "no-data",
        message: neverAny
          ? `${meta.label} has been zero throughout its history — say so in words`
          : measured.length < 2
            ? KEYED_SOURCES.has(from.source)
              ? `no swaps are recorded for ${meta.label} in that window — say so in words`
              : `${meta.label} has fewer than two measured points in that window — answer in words, or chart a longer window`
            : `${meta.label} is zero throughout that window — say so in words; a flat line at zero is not a chart`,
        closest: req.range === "all" || neverAny ? [] : [{ series: [spec], range: "all" }],
        pages: pagesOf([{ meta }]),
      };
    }
    if (req.scale === "log" && !drawsOnLog(values)) {
      return {
        reason: "log-zero",
        message: `${meta.label} never stays above zero for two periods running there, so a log axis would draw nothing of it — use the linear scale`,
        closest: [{ series: req.series, scale: "linear" }],
      };
    }
    series.push({ spec, values, floors, ...(of === undefined ? {} : { of }) });
    if (!monthly && grain !== "day") {
      const running = lastPeriodIsPartial(window) ? window.starts.length - 1 : -1;
      readTo.set(
        meta.key,
        meta.kind === "stock"
          ? closingDays(points, window)
          : window.starts.map((_, i) => (i === running ? today - DAY_SECONDS : null)),
      );
    }
  }
  const late =
    notYet.length === 0
      ? ""
      : `${notYet.join(", ")} began only after that window or in its last ${grain}`;
  if (series.length === 0) {
    return {
      reason: "no-data",
      message: `${late}, so there is nothing to chart — say so in words, or chart a longer window`,
      closest: [{ series: req.series, range: "all" }],
      pages: pagesOf(entries),
    };
  }
  const labelled = series.map((s) => ({
    spec: s.spec,
    label: plottableSeries(s.spec).label,
    values: s.values,
  }));
  const scale = req.scale === "auto" ? readableScale(req.type, labelled) : req.scale;
  const spread = scale === "log" ? null : linearSpreadRefusal(req, labelled);
  if (spread !== null) {
    return late === "" ? spread : { ...spread, message: `${spread.message}. ${late}: say so` };
  }

  // Leading periods where no series has a value are not drawn: "all" of a series that began in 2025
  // starts in 2025, and the caption names that start.
  const lead = Math.min(...series.map((s) => s.values.findIndex((v) => v !== null)));
  const trimmed = lead > 0 ? series.map((s) => trimLeading(s, lead)) : series;

  const chart: PlottedChart = {
    v: 2,
    type: req.type,
    scale,
    grain,
    timestamps: window.starts.slice(lead),
    series: trimmed,
    partialLast: lastPeriodIsPartial(window),
    reachesPresent: req.toDay >= today,
    range: req.range,
  };
  const readings = {
    readTo: new Map([...readTo].map(([key, days]) => [key, days.slice(lead)])),
    late,
  };
  return { chart, content: modelContent(chart, nowMs, readings) };
}

/** A series without its first `n` periods, its floor indices shifted to match. */
function trimLeading(s: PlottedSeries, n: number): PlottedSeries {
  return {
    spec: s.spec,
    values: s.values.slice(n),
    floors: s.floors.filter((i) => i >= n).map((i) => i - n),
    ...(s.of === undefined ? {} : { of: s.of.slice(n) }),
  };
}

/** A period as a reader names it. */
function periodName(grain: PlotGrain, t: number): string {
  const day = utcDayFromSeconds(t);
  return grain === "month" ? day.slice(0, 7) : grain === "week" ? `week of ${day}` : day;
}

/** What the model must know of the reading that the chart itself does not carry. */
export interface ChartReadings {
  /**
   * Per series key, the day each week's or month's value reaches: the day of a closing value, and
   * for a total only the running period's last finished day. Null where the period says it all.
   */
  readTo: ReadonlyMap<string, readonly (number | null)[]>;
  /** Which series asked for began too late to be drawn, in words; empty when all are. */
  late: string;
}

/**
 * What the model reads. The caption and caveats are the console's own; the summary gives it the few
 * figures a sentence about a shape needs (first, last, extremes, the change), already formatted, so
 * describing the chart takes no arithmetic and no number the chart does not hold.
 */
export function modelContent(chart: PlottedChart, nowMs: number, readings: ChartReadings): string {
  const summaries = chart.series.map((s) => {
    const meta = plottableSeries(s.spec);
    const measured = s.values
      .map((v, i) => ({ v, i, at: periodName(chart.grain, chart.timestamps[i]!) }))
      .filter((p): p is { v: number; i: number; at: string } => p.v !== null);
    const first = measured[0]!;
    const last = measured[measured.length - 1]!;
    // A total still running only grows: it may already be the highest, but on the 2nd of a month it
    // is not the lowest. A share of an unfinished month may still move both ways.
    const finished = measured.filter((p) => !chart.partialLast || p.i < s.values.length - 1);
    const among = (kinds: readonly PlotKind[]) =>
      kinds.includes(meta.kind) || finished.length === 0 ? measured : finished;
    const high = among(["stock", "flow"]).reduce((a, b) => (b.v > a.v ? b : a));
    const low = among(["stock"]).reduce((a, b) => (b.v < a.v ? b : a));
    const reached = (i: number) => {
      const day = readings.readTo.get(meta.key)?.[i];
      if (day == null) return {};
      const to = utcDayFromSeconds(day);
      return meta.kind === "stock" ? { closedOn: to } : { totalSoFarThrough: to };
    };
    /*
     * One precision for the whole series. A balance that moved by less than 1,000 ZEC keeps its
     * decimals: whole ZEC would show a move its own change denies.
     */
    const change = Math.abs(last.v - first.v);
    const exact = meta.kind === "stock" && change > 0 && quotesExactly(meta.unit, change);
    const quote = exact ? formatPlotExact : formatPlotQuoted;
    // A share names its denominator, the month's blocks, beside every figure quoted.
    const text = (p: { v: number; i: number; at: string }) => ({
      period: p.at,
      ...reached(p.i),
      ...(chart.partialLast && p.i === s.values.length - 1 ? { stillRunning: true } : {}),
      value: quote(meta.unit, p.v),
      ...(s.of?.[p.i] != null ? { ofBlocks: formatCount(s.of[p.i]!) } : {}),
    });
    return {
      series: meta.label,
      measuredPeriods: measured.length,
      periods: s.values.length,
      first: text(first),
      last: text(last),
      highest: text(high),
      lowest: text(low),
      // A closing value's change across the window is ours to state; a flow's has no meaning.
      ...(meta.kind === "stock"
        ? {
            changeFirstToLast: `${last.v - first.v >= 0 ? "+" : "−"}${quote(meta.unit, change)}${
              first.v === 0
                ? ""
                : ` (${last.v >= first.v ? "+" : "−"}${(Math.abs((last.v - first.v) / first.v) * 100).toFixed(1)}%)`
            }`,
          }
        : {}),
      ...(s.floors.length > 0 ? { periodsThatAreFloors: s.floors.length } : {}),
    };
  });
  const crosschain = chart.series.some((s) => s.spec.family === "crosschain");
  const kinds = new Set(chart.series.map((s) => plottableSeries(s.spec).kind));
  const note = [
    `The reader sees this chart with your answer: ${chartCaption(chart)}${
      chart.scale === "linear" ? ", on a linear scale" : ""
    }.`,
    ...chartCaveats(chart),
    ...(chart.reachesPresent
      ? [
          'Its last figures belong to the day or period beside them: name it, never "now" or "today".',
        ]
      : []),
    ...(chart.partialLast && (kinds.has("flow") || kinds.has("level"))
      ? [
          `${kinds.has("level") ? "The highest and lowest are" : "The lowest is"} of the finished ${chart.grain}s, not the one still running.`,
        ]
      : []),
    ...(readings.late === "" ? [] : [`Not on it: ${readings.late}. Say so.`]),
    ...(crosschain
      ? [
          "Cross-chain series count the completed swaps this explorer indexed through public venues: a floor on real movement, never a total.",
        ]
      : []),
    "Every number on it was read by this explorer. Open with what changed and when, never with what the chart plots or its scale. One to three sentences, with only the figures that carry it, quoted from the summary below. Never go through the series one by one, never use a list, never reproduce its points as a table or a drawing, never call it an image, and call it 'the chart', never above or below. It is not carried into later turns: to show it again, chart it again.",
  ].join(" ");
  const retrievedAt = new Date(nowMs).toISOString();
  return `<note source="chart">\n${note}\n</note>\n<data source="chart" retrieved-at="${retrievedAt}">\n${DATA_NOTICE}\n${JSON.stringify(summaries, null, 1).replace(/</g, "\\u003c")}\n</data>`;
}
