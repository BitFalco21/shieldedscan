import { COIN_AGE_BANDS, dayBefore, type CoinAgeBandKey, type CoinAgeBandTotal } from "./coin-age";

/**
 * Coins waking up: transparent ZEC spent at least a year after the block that created it.
 *
 * A woken coin's age is read with the coin-age chart's own bands, measured on the day a block
 * spent it, so the two never disagree about how old a coin was. The bands from one year up are
 * the woken ones; a younger coin moving is ordinary traffic.
 */

/** The coin-age bands that count as woken, youngest first. */
export const WOKEN_BAND_KEYS = [
  "1y2y",
  "2y3y",
  "3y5y",
  "5y",
] as const satisfies readonly CoinAgeBandKey[];

export type WokenBandKey = (typeof WOKEN_BAND_KEYS)[number];

export const WOKEN_BANDS = WOKEN_BAND_KEYS.map((key) => COIN_AGE_BANDS.find((b) => b.key === key)!);

/** The age a coin must reach to count as woken, in calendar months: the youngest woken band's lower edge. */
export const WOKEN_MIN_MONTHS = 12;

/** Value woken in one band. */
export interface WokenBand {
  key: WokenBandKey;
  valueZat: number;
  outputs: number;
}

/** One spend day's woken value in one band, as the coin-age matrix holds it. */
export interface WokenDayRow {
  day: string;
  band: WokenBandKey;
  valueZat: number;
  outputs: number;
}

/** Everything a window is cut from: the whole history, read once. */
export interface WokenSeries {
  /** Every coin-age day in order, with its closing height. */
  days: { day: string; lastHeight: number }[];
  rows: WokenDayRow[];
  /** The coin-age table's watermark; its day is still filling. Null before it has a day. */
  applied: { height: number; day: string } | null;
  /** Unspent value by coin-age band at the watermark. */
  latest: CoinAgeBandTotal[] | null;
}

/** A period's (or a window's) woken value. */
export interface WokenSums {
  valueZat: number;
  outputs: number;
  bands: WokenBand[];
}

export interface WokenPoint extends WokenSums {
  /** The period's first UTC day: the day itself, or the month's first day. */
  periodStart: string;
  /** Set when the window starts inside the period: the first day it counts. */
  from?: string;
  /** Set when the window ends inside the period: the last day it counts. */
  through?: string;
}

/** Transparent value unspent for a year or more, at the coin-age table's newest block. */
export interface UnspentOverOneYear {
  asOf: string;
  height: number;
  valueZat: number;
  /** Every unspent transparent output's value: the share's denominator. */
  totalZat: number;
  bands: { key: WokenBandKey; valueZat: number }[];
}

export type WokenInterval = "day" | "month";

export interface WokenWindow {
  interval: WokenInterval;
  /** The whole days counted, inclusive; null when the window holds none. */
  counted: { from: string; to: string } | null;
  /**
   * Null when no whole day of the window is counted yet (today, or a day the coin-age table has
   * not passed): not measured, never zero. A window wholly before the chain began is a real zero.
   */
  totals: WokenSums | null;
  points: WokenPoint[];
  unspentOverOneYear: UnspentOverOneYear | null;
  notes: string[];
}

/** Every band's value summed. */
export const wokenTotalZat = (p: { bands: readonly { valueZat: number }[] }) =>
  p.bands.reduce((s, b) => s + b.valueZat, 0);

function newSums(): WokenSums {
  return {
    valueZat: 0,
    outputs: 0,
    bands: WOKEN_BAND_KEYS.map((key) => ({ key, valueZat: 0, outputs: 0 })),
  };
}

function add(s: WokenSums, r: WokenDayRow) {
  const b = s.bands.find((x) => x.key === r.band)!;
  b.valueZat += r.valueZat;
  b.outputs += r.outputs;
  s.valueZat += r.valueZat;
  s.outputs += r.outputs;
}

const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const monthLastDay = (day: string) =>
  new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);

/**
 * The window `from`..`to` (UTC days, `to` exclusive, null for no edge) cut from the series, by day
 * or month. Only whole days count: a day counts once the coin-age table has moved past it, so the
 * watermark's own day never does. Every day the table holds in the window gets its period, so a
 * quiet day reads zero, never missing.
 */
export function wokenWindow(
  series: WokenSeries,
  w: { from: string | null; to: string | null; interval: WokenInterval },
): WokenWindow {
  const notes: string[] = [];
  const first = series.days[0]?.day;
  if (series.applied === null || first === undefined) {
    return {
      interval: w.interval,
      counted: null,
      totals: null,
      points: [],
      unspentOverOneYear: null,
      notes: ["Nothing is computed yet."],
    };
  }
  const lastClosed = dayBefore(series.applied.day, { days: 1 });
  const windowLast = w.to === null ? null : dayBefore(w.to, { days: 1 });
  const firstDay = w.from !== null && w.from > first ? w.from : first;
  const lastDay = windowLast !== null && windowLast < lastClosed ? windowLast : lastClosed;
  if (windowLast === null || windowLast > lastClosed) {
    notes.push(
      `Counted through ${lastClosed}: a day counts once the coin-age table has moved past it.`,
    );
  }

  const periodOf = (day: string) => (w.interval === "month" ? monthOf(day) : day);
  const periods = new Map<string, WokenSums>();
  for (const d of series.days) {
    if (d.day >= firstDay && d.day <= lastDay && !periods.has(periodOf(d.day))) {
      periods.set(periodOf(d.day), newSums());
    }
  }
  const totals = newSums();
  for (const r of series.rows) {
    if (r.day < firstDay || r.day > lastDay) continue;
    let period = periods.get(periodOf(r.day));
    if (period === undefined) periods.set(periodOf(r.day), (period = newSums()));
    add(period, r);
    add(totals, r);
  }
  const points: WokenPoint[] = [...periods.keys()].sort().map((p) => {
    const end = w.interval === "month" ? monthLastDay(p) : p;
    return {
      periodStart: p,
      ...(p < firstDay ? { from: firstDay } : {}),
      ...(end > lastDay ? { through: lastDay } : {}),
      ...periods.get(p)!,
    };
  });

  let unspentOverOneYear: UnspentOverOneYear | null = null;
  if (series.latest !== null) {
    const bands = WOKEN_BAND_KEYS.map((key) => ({
      key,
      valueZat: series.latest!.find((b) => b.key === key)?.valueZat ?? 0,
    }));
    unspentOverOneYear = {
      asOf: series.applied.day,
      height: series.applied.height,
      valueZat: bands.reduce((a, b) => a + b.valueZat, 0),
      totalZat: series.latest.reduce((a, b) => a + b.valueZat, 0),
      bands,
    };
  }
  return {
    interval: w.interval,
    counted: lastDay >= firstDay ? { from: firstDay, to: lastDay } : null,
    totals: lastDay >= firstDay || (windowLast !== null && windowLast < first) ? totals : null,
    points,
    unspentOverOneYear,
    notes,
  };
}

/** A window as the page reads it: the last `windowDays` whole days, or all of history when null. */
export interface OldCoinsSpent extends WokenWindow {
  windowDays: number | null;
}
