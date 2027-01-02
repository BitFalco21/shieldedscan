import {
  isOneOf,
  MAX_PLOT_SERIES,
  maxSeriesFor,
  parseSeriesSpec,
  PLOT_FAMILIES,
  PLOT_SCALES,
  PLOT_TYPES,
  plottableSeries,
  seriesKey,
  sharedChartProblem,
  type ChartRange,
  type PlotScale,
  type PlotSeriesSpec,
  type PlotType,
} from "@/domain";
import { closestForUnknown, type ChartRefusal } from "./chart-refusal";
import { parseDayWindow } from "./day-window";

/**
 * `make_chart`'s arguments, validated. The model chooses only WHAT to plot: series specs from closed
 * lists, a window and two drawing options. Nothing it sends is a figure, and anything that is not
 * one of these keys is refused by name rather than ignored, so a call carrying `values` or `title`
 * fails loudly instead of looking like it worked.
 */

export const CHART_ARG_KEYS = ["series", "range", "from", "to", "type", "scale"] as const;

/**
 * A validated request. It holds specs, enums and UTC day starts; `chart-args.test.ts` asserts at
 * compile time that no field is a free number, because the window's day starts are the only numbers
 * here and they come from parsed day strings or the clock, never from the model.
 */
export interface ChartRequest {
  series: PlotSeriesSpec[];
  type: PlotType;
  /** `auto`: linear where every line can be read on it, log where one would lie flat. */
  scale: PlotScale | "auto";
  /** Unix seconds at a UTC day start, inclusive. */
  fromDay: number;
  /** Unix seconds at a UTC day start, exclusive. */
  toDay: number;
  /** The trailing preset asked for, or null for an absolute window. */
  range: ChartRange | null;
  /** The reader asked for figures per month: a year is drawn in months, not weeks. */
  perMonth: boolean;
}

/**
 * A reader naming a scale: the word most European languages share, then the other scripts. A bare
 * "log" counts unless it is the other kind ("the reorg log", "log in"). It may stand in any turn, so
 * a follow-up keeps the scale asked for earlier.
 */
const NAMES_A_SCALE = new RegExp(
  [
    String.raw`(?<!\b(?:reorg|change|transaction|error|event|server|audit)\s+)\blog\b(?!(?:\s+(?:in|out|into|file|book|entry|entries)|-in)\b)`,
    String.raw`\b(?:semi-?log|log-?(?:scale|10|log)|logar[iyí])`,
    String.raw`\blin[eé]a[irl]`,
    String.raw`\b(?:normal|regular|arithmetic)\s+(?:scale|axis)`,
    "логариф|лінійн|линейн|лог\\S*\\s+шкал",
    "对数|對數|対数|(?<![ァ-ヶー])ログ(?!イン|アウト)|线性|線性|線形|リニア|(?<!블)로그(?!인|아웃)|선형",
  ].join("|"),
  "i",
);

/**
 * A reader asking for figures per month, then per day or week, in the languages most often seen. A
 * word missed here leaves the grain to the window, as for a reader who named none.
 */
const NAMES_MONTHS = new RegExp(
  [
    String.raw`\b(?:each|every|per|by)\s+(?:calendar\s+)?months?\b(?![\s-]+end)(?<!\bby\s+month(?=['’]s\b))|\bmonthly\b`,
    String.raw`\beach\s+of\s+the\s+(?:\w+\s+){0,2}months\b|\ball\s+(?:\d+|six|twelve)\s+months\b|\bmonth[- ](?:by|over|on|to)[- ]month\b`,
    String.raw`\b(?:par|chaque)\s+mois\b|\bmois\s+par\s+mois\b|\bmens(?:uel|u?al|u?ais|il)`,
    String.raw`\b(?:por|cada)\s+m[eê]s(?![a-z])|\bm[eê]s\s+a\s+m[eê]s(?![a-z])|\b(?:al|ogni|per)\s+mese\b`,
    String.raw`\b(?:pro|jeden)\s+monat\b|\bmonatlich|\b(?:per|elke)\s+maand\b|\bmaandelijks`,
    String.raw`\bmiesięczn|\bco\s+miesiąc|\baylık|\bher\s+ay(?![a-zığüşöç])|\bbulanan\b|\b(?:per|setiap)\s+bulan\b`,
    "помесячн|ежемесячн|каждый месяц|по месяцам|щомісяц|по місяцях|شهري(?!ن)|كل شهر|मासिक|हर महीने",
    "每个?月|每個月|按月|毎月|月ごと|月別|매월|매달|월별",
  ].join("|"),
  "gi",
);
const NAMES_DAYS_OR_WEEKS = new RegExp(
  [
    String.raw`\b(?:each|every|per|by|in)\s+(?:days?|weeks?)\b|\b(?:daily|weekly)\b`,
    String.raw`\b(?:day|week)[- ](?:by|over)[- ](?:day|week)\b`,
    String.raw`\b(?:par|chaque)\s+(?:jour|semaine)\b|\bquotidien|\bhebdo`,
    String.raw`\b(?:por|cada)\s+(?:d[ií]a|semana)|\bdi[aá]ri|\bseman(?:al|ais)|\b(?:al|ogni)\s+giorno\b|\bsettiman(?:al|e\b)`,
    String.raw`\b(?:pro|jeden)\s+tag\b|\btäglich|\b(?:pro|jede)\s+woche\b|\bwöchentlich|\b(?:per|elke)\s+(?:dag|week)\b|\bdagelijks|\bwekelijks`,
    String.raw`\bdzienn|\btygodniow|\bgünlük|\bhaftalık|\bharian\b|\bmingguan\b`,
    "ежедневн|по дням|еженедельн|по неделям|щоденн|щотижн|يومي(?!ن)|أسبوعي(?!ن)|दैनिक|साप्ताहिक",
    "每天|每日|每周|每週|按天|按日|按周|按週|毎日|毎週|日ごと|週ごと|日別|週別|매일|매주|일별|주별",
  ].join("|"),
  "gi",
);

/** Whether the grain the reader named last is the month, so a follow-up keeps it or changes it. */
function asksPerMonth(userText: string): boolean {
  const last = (re: RegExp) => [...userText.matchAll(re)].at(-1)?.index ?? -1;
  return last(NAMES_MONTHS) > last(NAMES_DAYS_OR_WEEKS);
}

const refuse = (
  reason: ChartRefusal["reason"],
  message: string,
  extra: Omit<ChartRefusal, "reason" | "message"> = {},
): ChartRefusal => ({ reason, message, ...extra });

export const isRefusal = (v: unknown): v is ChartRefusal =>
  typeof v === "object" && v !== null && "reason" in v && "message" in v;

/** The request, or the refusal the model should see to correct its call or answer in words. */
export function parseChartArgs(
  args: Record<string, unknown>,
  nowMs: number,
  /** What the reader typed. A scale they never named is the model's guess, and is dropped. */
  userText?: string,
): ChartRequest | ChartRefusal {
  const unknown = Object.keys(args).filter((k) => !isOneOf(CHART_ARG_KEYS, k));
  if (unknown.length > 0) {
    const nearest = closestForUnknown(args);
    if (nearest?.reason === "per-address") return nearest;
    return refuse(
      "bad-parameter",
      `unknown argument ${unknown.join(", ")} — make_chart takes no figures, titles or data: name the series and this explorer reads every number itself. Arguments are ${CHART_ARG_KEYS.join(", ")}`,
    );
  }

  const series = parseSeries(args.series);
  if (isRefusal(series)) return series;

  const type = args.type ?? "line";
  if (typeof type !== "string" || !isOneOf(PLOT_TYPES, type)) {
    return refuse("bad-parameter", `type must be one of ${PLOT_TYPES.join(", ")}`);
  }
  const scale = args.scale ?? "linear";
  if (typeof scale !== "string" || !isOneOf(PLOT_SCALES, scale)) {
    return refuse("bad-parameter", `scale must be one of ${PLOT_SCALES.join(", ")}`);
  }
  const named =
    args.scale !== undefined && (userText === undefined || NAMES_A_SCALE.test(userText));
  if (type === "area" && scale === "log" && named) {
    return refuse(
      "bad-parameter",
      "an area needs a zero to fill down to, and a log axis has none — use a line on a log scale",
      { closest: [{ ...args, type: "line" }] },
    );
  }

  const window = parseDayWindow(args, nowMs, (patch) => ({ series, ...patch }));
  if (isRefusal(window)) return window;

  return {
    series,
    type,
    scale: named ? scale : "auto",
    ...window,
    perMonth: userText !== undefined && asksPerMonth(userText),
  };
}

function parseSeries(raw: unknown): PlotSeriesSpec[] | ChartRefusal {
  if (!Array.isArray(raw) || raw.length === 0) {
    return refuse(
      "bad-parameter",
      `series must be a list of 1 to ${MAX_PLOT_SERIES} series (or the shielded pools together), each {family, …parameters}; families are ${PLOT_FAMILIES.join(", ")}`,
    );
  }
  // A list far past the cap is refused before any of it is parsed.
  if (raw.length > 4 * MAX_PLOT_SERIES) {
    return refuse("too-many-series", `at most ${MAX_PLOT_SERIES} series on one chart`);
  }
  const specs: PlotSeriesSpec[] = [];
  for (const item of raw) {
    const parsed = parseSeriesSpec(item);
    if (!parsed.ok) {
      const record =
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : { item };
      const nearest =
        parsed.reason === "not-chartable" || parsed.reason === "bad-parameter"
          ? closestForUnknown(record)
          : null;
      if (nearest !== null) return { ...nearest, message: `${parsed.message}; ${nearest.message}` };
      return refuse(parsed.reason, parsed.message);
    }
    // The same series twice is drawn once; a duplicate spelled two ways is still one series.
    if (!specs.some((s) => seriesKey(s) === seriesKey(parsed.spec))) specs.push(parsed.spec);
  }
  const metas = specs.map(plottableSeries);
  if (specs.length > maxSeriesFor(metas)) {
    return refuse(
      "too-many-series",
      `at most ${MAX_PLOT_SERIES} series on one chart, or the shielded pools together: past that, lines stop being tellable apart`,
      { closest: [{ series: specs.slice(0, MAX_PLOT_SERIES) }] },
    );
  }
  const problem = sharedChartProblem(metas);
  if (problem !== null) {
    return refuse(
      new Set(metas.map((m) => m.axis)).size > 1 ? "mixed-measures" : "split",
      problem,
      {
        closest: specs.map((s) => ({ series: [s] })),
        pages: metas.flatMap((m) => (m.chartSlug === null ? [] : [m.chartSlug])),
      },
    );
  }
  return specs;
}
