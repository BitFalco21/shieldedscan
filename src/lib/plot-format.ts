import type { PlotUnit } from "@/domain/plottable";
import { ZATS_PER_ZEC } from "@/domain/transaction";
import { coinTicker } from "./network";
import {
  compactCountTick,
  formatBytes,
  formatCount,
  formatSharePct,
  formatShareTick,
  formatUsd,
  formatUsdTick,
  formatUsdExact,
  formatZec,
  formatZecCompact,
  formatZecTick,
  formatZecWhole,
} from "./format";

/**
 * How a plotted value reads, by unit: the hover readout, the axis ticks, and the exact form for a
 * table or a sentence. One table, used by the console and by the summary the agent is handed, so
 * the figure Zeno quotes and the chart beside it come from the same formatters.
 */

const wholeDifficulty = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** The readout beside the cursor. */
export function formatPlotValue(unit: PlotUnit, v: number): string {
  switch (unit) {
    case "zat":
      return formatZecCompact(v);
    case "count":
      return formatCount(Math.round(v));
    case "usd":
      return formatUsd(v);
    case "difficulty":
      return wholeDifficulty(v);
    case "bytes":
      return formatBytes(Math.round(v));
    case "pct":
      return formatSharePct(v);
  }
}

/**
 * An axis tick: a reference line, so only as precise as reading the line needs, and exact at the
 * round values the axis steps by. Bytes print as bytes: the axis steps in tens, and in 1,024-byte
 * kB a 2,000-byte line would read "1.95 kB", or wrongly "2.0 kB".
 */
export function formatPlotTick(unit: PlotUnit, v: number): string {
  switch (unit) {
    case "zat":
      return formatZecTick(v);
    case "count":
    case "difficulty":
      return compactCountTick(v);
    case "usd":
      return formatUsdTick(v);
    case "bytes":
      return Number.isInteger(v) ? `${formatCount(v)} B` : "";
    case "pct":
      return formatShareTick(v);
  }
}

/**
 * A decade tick on a log axis. Every power of ten reads in one compact form, so the 1,000 tick is
 * "1K ZEC" between "100 ZEC" and "10K ZEC" rather than the only one spelled out; a linear axis keeps
 * `formatPlotTick`, where 1,000–9,999 is printed whole so 2,500 never reads as "2.5K".
 */
export function formatPlotLogTick(unit: PlotUnit, v: number): string {
  if (unit === "zat" && v >= 1_000 * ZATS_PER_ZEC && v < 10_000 * ZATS_PER_ZEC) {
    return `${formatCount(v / ZATS_PER_ZEC / 1_000)}K ${coinTicker}`;
  }
  return formatPlotTick(unit, v);
}

/**
 * The figure as a sentence quotes it: from 1,000 ZEC up, whole ZEC, since eight decimals of a pool's
 * balance hide its size. The table view keeps the exact one.
 */
export function formatPlotQuoted(unit: PlotUnit, v: number): string {
  return quotesExactly(unit, v) ? formatPlotExact(unit, v) : formatZecWhole(v);
}

/** Whether a sentence quotes this figure exactly, rather than in whole ZEC. */
export const quotesExactly = (unit: PlotUnit, v: number): boolean =>
  unit !== "zat" || Math.abs(v) < 1_000 * ZATS_PER_ZEC;

/** The exact figure, for the table view. */
export function formatPlotExact(unit: PlotUnit, v: number): string {
  switch (unit) {
    case "zat":
      return formatZec(v);
    case "count":
      return formatCount(v);
    case "usd":
      return formatUsdExact(v);
    case "difficulty":
      return wholeDifficulty(v);
    case "bytes":
      return formatBytes(Math.round(v));
    case "pct":
      return formatSharePct(v, 2);
  }
}
