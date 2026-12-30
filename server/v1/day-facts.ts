import { Hono } from "hono";
import type { Pool } from "pg";
import {
  LARGEST_MAX,
  LARGEST_MEASURES,
  VALUE_EDGES_ZAT,
  type LargestMeasure,
} from "@/domain/day-facts";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";
import { Cached } from "../cached";
import {
  UNSTATED_FLOOR,
  loadBlockFactsDays,
  loadBlockFactsWindow,
  loadLargest,
  loadOutputTypeDays,
  loadVersionDays,
  mergeBlockFacts,
  type BlockFacts,
  type BlockFactsAt,
  type BlockFactsDay,
  type CountedDay,
  type LargestWindow,
  type LiveBlockFacts,
  type OutputTypeDayRow,
  type VersionDayRow,
  isSettled,
} from "../day-facts";
import { parseSeriesWindow, type SeriesWindow } from "./analytics-series";
import { amount } from "./format";
import { routeGroupErrors, setCache } from "./http";
import { createKeyedCache } from "./keyed-cache";
import { ParamError, parseAtParam, parseOptionalDayEdges, rejectUnknown } from "./params";

/**
 * `/v1/analytics/blocks`, `/largest`, `/tx-versions` and `/output-types`: figures for any period of
 * the chain's history, from the tables `server/day-facts.ts` keeps. The block figures also answer
 * by the hour, read from the blocks themselves for a window of a few days. Builders are pure, so
 * the arithmetic is tested without a database.
 */

export const V1_ANALYTICS_BLOCKS_PATH = "/v1/analytics/blocks";
export const V1_LARGEST_PATH = "/v1/analytics/largest";
export const V1_TX_VERSIONS_PATH = "/v1/analytics/tx-versions";
export const V1_OUTPUT_TYPES_PATH = "/v1/analytics/output-types";
export const V1_DAY_FACTS_PATHS = [
  V1_ANALYTICS_BLOCKS_PATH,
  V1_LARGEST_PATH,
  V1_TX_VERSIONS_PATH,
  V1_OUTPUT_TYPES_PATH,
];

export const ANALYTICS_BLOCKS_BASIS =
  "blocks by the time in their header, UTC. A block's interval is its header time less that of the block below it, so it belongs to the period the block that ended it falls in, and can be negative: miners set these times. `average` is over the period's blocks; `longest.height` is the block that ended the longest one, the lowest where `ties` is above 1. `fees.blocks` is how many of the period's blocks have a known fee total, which `fees.value` sums. Coinbase transactions are left out of `transactions` and counted apart: one per block.";

export const LARGEST_BASIS =
  "`transparent` ranks transactions by what they paid to transparent outputs, change included, so it can exceed what changed hands; a transaction that paid none, such as a shielding without change, counts by what it spent from them. Coinbase is left out. `shielding` and `unshielding` rank by what crossed into or out of the shielded pools, and `migration` by what moved between two pools, each published by the pools themselves. What moves inside a pool is encrypted and appears nowhere here. `counts` is how many of the period's transactions reached each amount; `counts.unmeasured` have an amount this index cannot state or a net amount below zero, and a transaction that moved value between pools in more than one direction is in no crossing measure.";

export const TX_VERSIONS_BASIS =
  "every transaction in the chain by the version number it carries and its privacy kind. A version is a format, not a pool: v4 can carry Sprout and Sapling, v5 Sapling and Orchard, v6 Ironwood too.";

export const OUTPUT_TYPES_BASIS =
  "every transparent output created, by the script type our node names: `pubkeyhash` pays a t1 address, `scripthash` a t3 address, `nulldata` is OP_RETURN, which carries data and pays nobody, `pq-bonsai` is a post-quantum output. `transactions` counts those with at least one output of that type, so a transaction with two types is in both.";

const HOUR = 3_600;
/** The longest window read from the blocks themselves: about 24,000 of them at a block every 25 seconds. */
const LIVE_MAX_DAYS = 7;
/** 2016-10-28, the UTC day of the first block. */
const GENESIS_DAY_TS = Date.UTC(2016, 9, 28) / 1000;

const dayStart = (ts: number) => Math.floor(ts / DAY_SECONDS) * DAY_SECONDS;
const monthStart = (ts: number) => {
  const d = new Date(ts * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
};
const minuteText = (ts: number) => `${new Date(ts * 1000).toISOString().slice(0, 16)}Z`;

const PERIOD_CUT =
  "A point with `complete: false` is counted only in part: the window cuts it, or it is not over.";

/** The window's days that are counted, and the newest day that is, in the window or not. */
interface Counted {
  days: readonly CountedDay[];
  newest: number;
}

/** How far a live read reaches: see `LiveBlockFacts`. */
type LiveReach = { tip: number } & Pick<LiveBlockFacts, "settledTo">;

/**
 * What a window over the stored days does not cover: days after the newest one counted, days
 * counted before they were over, and days before the newest that are not counted at all.
 */
function dayGaps(w: { fromTs: number; toTs: number }, c: Counted, nowSec: number): string[] {
  const gaps: string[] = [];
  if (w.toTs > c.newest + DAY_SECONDS && c.newest < dayStart(nowSec)) {
    gaps.push(`Counted through ${utcDayFromSeconds(c.newest)}.`);
  }
  const open = c.days.filter((d) => !isSettled(d));
  for (const d of open.slice(-3)) {
    gaps.push(
      `${utcDayFromSeconds(d.day)} is counted only up to the block of ${minuteText(d.countedThrough)}.`,
    );
  }
  if (open.length > 3) gaps.push(`${open.length} of the window's days are counted only in part.`);
  const from = Math.max(w.fromTs, GENESIS_DAY_TS);
  const to = Math.min(w.toTs, c.newest + DAY_SECONDS);
  const missing = Math.max(0, Math.round((to - from) / DAY_SECONDS)) - c.days.length;
  if (missing > 0) gaps.push(`${missing} of the window's days are not counted yet.`);
  return gaps;
}

/** `gaps` make an answer partial; `notes` only explain it. */
const coverage = (gaps: string[], notes: string[] = []) => ({
  status: gaps.length === 0 ? ("complete" as const) : ("partial" as const),
  notes: [...gaps, ...notes],
});

/** A window with nothing counted in it has no figures: unmeasured, unless it precedes the chain. */
const nothingCounted = (w: { toTs: number }, gaps: string[]) =>
  w.toTs <= GENESIS_DAY_TS
    ? {
        coverage: coverage([], ["This window ends before the first block, 2016-10-28."]),
        data: null,
        unknowns: { data: "nonexistent" },
      }
    : {
        coverage: coverage(gaps.length === 0 ? ["Nothing in this window is counted yet."] : gaps),
        data: null,
        unknowns: { data: "unmeasured" },
      };

const nextMonthStart = (ts: number) => monthStart(monthStart(ts) + 32 * DAY_SECONDS);

/** A period's first second with a chain to count: October 2016 begins with the first block's day. */
const sinceGenesis = (start: number) => Math.max(start, GENESIS_DAY_TS);

/** Whether every day of the period starting at `start` is settled and inside the window. */
function periodComplete(
  start: number,
  interval: "day" | "month",
  w: { fromTs: number; toTs: number },
  settled: ReadonlySet<number>,
): boolean {
  const end = interval === "month" ? nextMonthStart(start) : start + DAY_SECONDS;
  const first = sinceGenesis(start);
  if (first < w.fromTs || end > w.toTs) return false;
  for (let d = first; d < end; d += DAY_SECONDS) if (!settled.has(d)) return false;
  return true;
}

const settledDays = (days: readonly CountedDay[]) =>
  new Set(days.filter(isSettled).map((d) => d.day));

// ------------------------------------------------------------------------------ blocks

type BlockInterval = "hour" | "day" | "month";

export interface BlocksWindow {
  from: string | null;
  to: string | null;
  interval: BlockInterval;
  fromTs: number;
  toTs: number;
  /** Read from the blocks: the window is short, or starts or ends within a day. */
  live: boolean;
}

export function parseBlocksWindow(q: Record<string, string>): BlocksWindow {
  const moment = (raw: string | undefined) => raw !== undefined && raw.includes("T");
  let fromTs: number | null;
  let toTs: number | null;
  if (moment(q.from) || moment(q.to)) {
    const edge = (name: "from" | "to") => {
      const raw = q[name] ?? "";
      const ts = moment(raw) ? parseAtParam(raw) : parseOptionalDayEdges({ from: raw }).fromTs;
      if (ts === null || ts % 60 !== 0) {
        throw new ParamError(
          "invalid_parameter",
          `${name} must be a UTC day or minute: YYYY-MM-DD or YYYY-MM-DDTHH:MMZ, and both are needed when either has a time`,
        );
      }
      return ts;
    };
    [fromTs, toTs] = [edge("from"), edge("to")];
    if (toTs <= fromTs) {
      throw new ParamError("invalid_parameter", "to must be later than from (to is exclusive)");
    }
  } else {
    ({ fromTs, toTs } = parseOptionalDayEdges(q));
  }
  const span = fromTs === null || toTs === null ? Infinity : toTs - fromTs;
  const live = span <= LIVE_MAX_DAYS * DAY_SECONDS;
  const interval = q.interval ?? (live ? "hour" : "month");
  if (interval !== "hour" && interval !== "day" && interval !== "month") {
    throw new ParamError("invalid_parameter", "interval must be one of hour, day, month");
  }
  if (!live && (interval === "hour" || moment(q.from) || moment(q.to))) {
    throw new ParamError(
      "invalid_parameter",
      `interval=hour, and a from or to with a time, need a window of at most ${LIVE_MAX_DAYS} days`,
    );
  }
  if (!live && interval === "day") parseSeriesWindow(q);
  return {
    from: q.from || null,
    to: q.to || null,
    interval,
    fromTs: fromTs ?? 0,
    toTs: toTs ?? Number.POSITIVE_INFINITY,
    live,
  };
}

function blocksOut(f: BlockFacts | null) {
  return {
    blocks: f?.blocks ?? 0,
    heights: f === null ? null : { first: f.firstHeight, last: f.lastHeight },
    transactions: {
      total: f === null ? 0 : f.transparentTxs + f.mixedTxs + f.shieldedTxs,
      transparent: f?.transparentTxs ?? 0,
      mixed: f?.mixedTxs ?? 0,
      fullyShielded: f?.shieldedTxs ?? 0,
      coinbase: f?.blocks ?? 0,
    },
    fees: {
      value: f === null || f.feeBlocks === 0 ? null : amount(f.feesZat),
      blocks: f?.feeBlocks ?? 0,
    },
    intervals: {
      averageSeconds:
        f === null || f.intervals === 0 ? null : Math.round((f.sumSeconds / f.intervals) * 10) / 10,
      longest: f?.longest ?? null,
      over10Minutes: f?.over600 ?? 0,
      over30Minutes: f?.over1800 ?? 0,
      over60Minutes: f?.over3600 ?? 0,
    },
  };
}

/** Why each null in one block of figures is null: no block to measure, or a fee not known. */
function blockUnknowns(path: string, f: BlockFacts | null): [string, string][] {
  if (f === null) {
    return ["heights", "fees.value", "intervals.averageSeconds", "intervals.longest"].map((k) => [
      `${path}.${k}`,
      "nonexistent",
    ]);
  }
  return [
    ...(f.feeBlocks === 0 ? [[`${path}.fees.value`, "unmeasured"] as [string, string]] : []),
    ...(f.longest === null
      ? ["averageSeconds", "longest"].map(
          (k) => [`${path}.intervals.${k}`, "nonexistent"] as [string, string],
        )
      : []),
  ];
}

/**
 * `rows` are the window's own: by hour for a live read asked hourly, by day otherwise. `read` is
 * how far the blocks reach for a live read and the days counted for a stored one. Live, an hour or
 * day before it without a block is a counted zero; stored, a day without a row is one not counted,
 * and is noted rather than drawn.
 */
export function buildBlocks(
  rows: readonly BlockFactsAt[],
  w: BlocksWindow,
  read: LiveReach | Counted,
  nowSec: number,
) {
  const tip = "tip" in read ? read.tip : null;
  const gaps =
    "tip" in read
      ? w.toTs > read.tip
        ? [`Counted through the newest block, mined at ${minuteText(read.tip)}.`]
        : w.toTs - 1 > read.settledTo
          ? ["The window ended so recently that a block stamped inside it can still arrive."]
          : []
      : dayGaps(w, read, nowSec);
  if (w.toTs <= GENESIS_DAY_TS || (tip === null ? rows.length === 0 : w.fromTs > tip)) {
    return nothingCounted(w, gaps);
  }
  const settled = "tip" in read ? null : settledDays(read.days);
  const settledTo = "tip" in read ? read.settledTo : 0;
  const complete = (start: number): boolean => {
    if (settled !== null) {
      return periodComplete(start, w.interval === "month" ? "month" : "day", w, settled);
    }
    const end =
      w.interval === "month"
        ? nextMonthStart(start)
        : start + (w.interval === "hour" ? HOUR : DAY_SECONDS);
    return sinceGenesis(start) >= w.fromTs && end <= w.toTs && end - 1 <= settledTo;
  };
  const periodOf = (ts: number) => (w.interval === "month" ? monthStart(ts) : ts);
  const periods = new Map<number, BlockFactsAt[]>();
  if (tip !== null && w.interval !== "month") {
    const step = w.interval === "hour" ? HOUR : DAY_SECONDS;
    const start = Math.floor(Math.max(w.fromTs, GENESIS_DAY_TS) / step) * step;
    for (let t = start; t < w.toTs && t <= tip; t += step) periods.set(t, []);
  }
  for (const r of rows) {
    const at = periodOf(r.start);
    periods.set(at, [...(periods.get(at) ?? []), r]);
  }
  const unknowns: Record<string, string> = {};
  const state = (path: string, f: BlockFacts | null) => {
    for (const [k, why] of blockUnknowns(path, f)) unknowns[k] = why;
    return blocksOut(f);
  };
  const label = (ts: number) => (w.interval === "hour" ? minuteText(ts) : utcDayFromSeconds(ts));
  const points = [...periods.entries()]
    .sort(([a], [b]) => a - b)
    .map(([start, days], i) => ({
      periodStart: label(start),
      complete: complete(start),
      ...state(`data.points.${i}`, mergeBlockFacts(days)),
    }));
  const totals = state("data.totals", mergeBlockFacts(rows));

  const notes = points.every((p) => p.complete) ? [] : [PERIOD_CUT];
  return {
    coverage: coverage(gaps, notes),
    data: { interval: w.interval, totals, points },
    unknowns,
  };
}

// ------------------------------------------------------------------------------ largest

export interface LargestQuery {
  by: LargestMeasure;
  limit: number;
}

export function parseLargestQuery(q: Record<string, string>): LargestQuery {
  const by = q.by ?? "transparent";
  if (!(LARGEST_MEASURES as readonly string[]).includes(by)) {
    throw new ParamError("invalid_parameter", `by must be one of ${LARGEST_MEASURES.join(", ")}`);
  }
  const limit = q.limit === undefined ? 10 : Number(q.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > LARGEST_MAX) {
    throw new ParamError(
      "invalid_parameter",
      `limit must be a whole number from 1 to ${LARGEST_MAX}`,
    );
  }
  return { by: by as LargestMeasure, limit };
}

export function buildLargest(read: LargestWindow, q: LargestQuery) {
  const stated = read.bands.filter((b) => b.floorZat !== UNSTATED_FLOOR);
  const unstated = read.bands.find((b) => b.floorZat === UNSTATED_FLOOR)?.txs ?? 0;
  const reached = (edge: number) =>
    stated.reduce((n, b) => (b.floorZat >= edge ? n + b.txs : n), 0);
  // Every amount up to the first that nothing reached.
  const none = VALUE_EDGES_ZAT.findIndex((edge) => reached(edge) === 0);
  const edges = none === -1 ? VALUE_EDGES_ZAT : VALUE_EDGES_ZAT.slice(0, none + 1);
  const shown = read.rows.slice(0, q.limit);
  const next = read.rows[q.limit];
  return {
    by: q.by,
    transactions: shown.map((r, i) => ({
      rank: i + 1,
      txid: r.txid,
      value: amount(r.valueZat),
      kind: r.kind === "shielded" ? "fullyShielded" : r.kind,
      height: r.height,
      timestamp: r.timestamp,
    })),
    /** Whether a transaction left out has the same amount as the last one listed. */
    tiedAtEnd: next !== undefined && next.valueZat === shown.at(-1)?.valueZat,
    counts: {
      transactions: stated.reduce((n, b) => n + b.txs, 0),
      atLeast: edges.map((edge) => ({ value: amount(edge), transactions: reached(edge) })),
      unmeasured: unstated,
    },
  };
}

// ------------------------------------------------------------------- versions, output types

type WireKind = "transparent" | "mixed" | "fullyShielded" | "coinbase";
const wireKind = (kind: string): WireKind =>
  kind === "shielded" ? "fullyShielded" : (kind as WireKind);

interface KindRow extends CountedDay {
  key: string;
  kind: string;
  n: number;
  txs: number;
}

/** Rows summed per period, then per key in `order`, each split by kind. */
function byKey(rows: readonly KindRow[], order: (a: string, b: string) => number) {
  const keys = new Map<string, { n: number; txs: number; kinds: Record<WireKind, number> }>();
  for (const r of rows) {
    const at = keys.get(r.key) ?? {
      n: 0,
      txs: 0,
      kinds: { transparent: 0, mixed: 0, fullyShielded: 0, coinbase: 0 },
    };
    at.n += r.n;
    at.txs += r.txs;
    at.kinds[wireKind(r.kind)] += r.n;
    keys.set(r.key, at);
  }
  return [...keys.entries()].sort(([a], [b]) => order(a, b));
}

function buildKinds<T>(
  rows: readonly KindRow[],
  w: SeriesWindow,
  nowSec: number,
  shape: (rows: readonly KindRow[]) => T,
) {
  const kept = rows.filter((r) => r.day >= w.fromTs && r.day < w.toTs);
  const periods = new Map<number, KindRow[]>();
  for (const r of kept) {
    const at = w.interval === "month" ? monthStart(r.day) : r.day;
    const list = periods.get(at);
    if (list) list.push(r);
    else periods.set(at, [r]);
  }
  const days = [...new Map(kept.map((r) => [r.day, r])).values()];
  const gaps = dayGaps(w, { days, newest: rows.at(-1)!.day }, nowSec);
  if (kept.length === 0) return nothingCounted(w, gaps);
  const settled = settledDays(days);
  const points = [...periods.entries()].map(([start, list]) => ({
    periodStart: utcDayFromSeconds(start),
    complete: periodComplete(start, w.interval, w, settled),
    ...shape(list),
  }));
  return {
    coverage: coverage(gaps, points.every((p) => p.complete) ? [] : [PERIOD_CUT]),
    data: { interval: w.interval, totals: shape(kept), points },
  };
}

export const buildTxVersions = (rows: readonly VersionDayRow[], w: SeriesWindow, nowSec: number) =>
  buildKinds(
    rows.map((r) => ({ ...r, key: String(r.version), n: r.txs })),
    w,
    nowSec,
    (list) => ({
      transactions: list.reduce((n, r) => n + r.n, 0),
      versions: byKey(list, (a, b) => Number(a) - Number(b)).map(([key, v]) => ({
        version: Number(key),
        transactions: v.n,
        byKind: v.kinds,
      })),
    }),
  );

export const buildOutputTypes = (
  rows: readonly OutputTypeDayRow[],
  w: SeriesWindow,
  nowSec: number,
) =>
  buildKinds(
    rows.map((r) => ({ ...r, key: r.type, n: r.outputs })),
    w,
    nowSec,
    (list) => ({
      outputs: list.reduce((n, r) => n + r.n, 0),
      types: byKey(list, (a, b) => a.localeCompare(b)).map(([type, v]) => ({
        type,
        outputs: v.n,
        transactions: v.txs,
        outputsByKind: v.kinds,
      })),
    }),
  );

// ------------------------------------------------------------------------------- routes

const MEMO_MS = 10 * 60 * 1000;
const STALE_MS = 30 * 60 * 1000;

export interface V1DayFactsDeps {
  /** Reads one memoised series each: a request costs nothing beyond the memo. */
  pool: Pool;
  /** The reads that depend on the window asked, on connections of their own. */
  windowPool?: Pool;
  now?: () => number;
  /** Injectable so the HTTP contract is testable without a database. */
  blockDays?: () => Promise<BlockFactsDay[]>;
  blockWindow?: (fromTs: number, toTs: number, seconds: number) => Promise<LiveBlockFacts>;
  largest?: (by: LargestMeasure, from: string, to: string, limit: number) => Promise<LargestWindow>;
  versionDays?: () => Promise<VersionDayRow[]>;
  outputTypeDays?: () => Promise<OutputTypeDayRow[]>;
}

/** An empty table is one not filled yet, never a chain without transactions. */
class NotCountedError extends Error {}

export function v1DayFactsRoutes(deps: V1DayFactsDeps): Hono {
  const app = new Hono();
  const now = deps.now ?? Date.now;
  const nowSec = () => Math.floor(now() / 1000);
  const windowPool = deps.windowPool ?? deps.pool;
  const memo = <T>(load: () => Promise<T[]>) => {
    const held = new Cached<T[]>(MEMO_MS, { staleMs: STALE_MS });
    return () =>
      held.get(async () => {
        const rows = await load();
        if (rows.length === 0) throw new NotCountedError("nothing is counted yet");
        return rows;
      });
  };
  const blockDays = memo(deps.blockDays ?? (() => loadBlockFactsDays(deps.pool)));
  const versionDays = memo(deps.versionDays ?? (() => loadVersionDays(deps.pool)));
  const typeDays = memo(deps.outputTypeDays ?? (() => loadOutputTypeDays(deps.pool)));
  const blockWindow =
    deps.blockWindow ??
    ((from: number, to: number, seconds: number) =>
      loadBlockFactsWindow(windowPool, from, to, seconds));
  const largest =
    deps.largest ??
    ((by: LargestMeasure, from: string, to: string, limit: number) =>
      loadLargest(windowPool, by, from, to, limit));
  /** Each answer for a minute: the same window is asked often. */
  const answers = createKeyedCache({ now, max: 200, maxBytes: 16 * 1024 * 1024 });
  const source = (id: string) => ({ name: "ShieldedScan", url: `${SITE}/api-docs#${id}` });

  app.onError(routeGroupErrors("the chain index could not answer just now; retry shortly", 30));

  /** The window's rows, and what they are counted from. */
  async function readBlocks(
    w: BlocksWindow,
  ): Promise<[readonly BlockFactsAt[], LiveReach | Counted]> {
    if (w.live) {
      const step = w.interval === "hour" ? HOUR : DAY_SECONDS;
      const { rows, tip, settledTo } = await blockWindow(w.fromTs, w.toTs, step);
      if (tip === null) throw new NotCountedError("no block is indexed yet");
      return [rows, { tip, settledTo }];
    }
    const days = await blockDays();
    const kept = days.filter((d) => d.day >= w.fromTs && d.day < w.toTs);
    return [kept, { days: kept, newest: days.at(-1)!.day }];
  }

  app.get(V1_ANALYTICS_BLOCKS_PATH, async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval"]);
    const w = parseBlocksWindow(q);
    const echo = { from: w.from, to: w.to, interval: w.interval };
    const body = await answers(`blocks:${JSON.stringify(echo)}`, 60_000, async () => {
      const [rows, read] = await readBlocks(w);
      return {
        query: echo,
        ...withBasis(buildBlocks(rows, w, read, nowSec()), "analytics-blocks", {
          basis: ANALYTICS_BLOCKS_BASIS,
        }),
        asOf: nowSec(),
      };
    });
    setCache(c, "series");
    return c.json(body);
  });

  function withBasis<T extends { coverage: unknown; data: unknown; unknowns?: unknown }>(
    built: T,
    id: string,
    { basis }: { basis: string },
  ) {
    return {
      coverage: built.coverage,
      source: source(id),
      basis,
      data: built.data,
      unknowns: built.unknowns ?? {},
    };
  }

  app.get(V1_LARGEST_PATH, async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["by", "from", "to", "limit"]);
    const { fromTs, toTs } = parseOptionalDayEdges(q);
    const query = parseLargestQuery(q);
    const echo = { by: query.by, from: q.from || null, to: q.to || null, limit: query.limit };
    const body = await answers(`largest:${JSON.stringify(echo)}`, 60_000, async () => {
      const tomorrow = dayStart(nowSec()) + DAY_SECONDS;
      const from = utcDayFromSeconds(Math.max(fromTs ?? 0, GENESIS_DAY_TS));
      const to = utcDayFromSeconds(Math.min(toTs ?? tomorrow, tomorrow));
      const read = await largest(query.by, from, to, query.limit);
      if (read.newest === null) throw new NotCountedError("nothing is counted yet");
      const window = { fromTs: fromTs ?? 0, toTs: toTs ?? Infinity };
      const gaps = dayGaps(window, { days: read.days, newest: read.newest }, nowSec());
      const built =
        read.days.length === 0
          ? nothingCounted(window, gaps)
          : { coverage: coverage(gaps), data: buildLargest(read, query) };
      return {
        query: echo,
        ...withBasis(built, "analytics-largest", { basis: LARGEST_BASIS }),
        asOf: nowSec(),
      };
    });
    setCache(c, "series");
    return c.json(body);
  });

  for (const [path, id, basis, build] of [
    [
      V1_TX_VERSIONS_PATH,
      "analytics-tx-versions",
      TX_VERSIONS_BASIS,
      async (w: SeriesWindow) => buildTxVersions(await versionDays(), w, nowSec()),
    ],
    [
      V1_OUTPUT_TYPES_PATH,
      "analytics-output-types",
      OUTPUT_TYPES_BASIS,
      async (w: SeriesWindow) => buildOutputTypes(await typeDays(), w, nowSec()),
    ],
  ] as const) {
    app.get(path, async (c) => {
      const q = c.req.query();
      rejectUnknown(q, ["from", "to", "interval"]);
      const w = parseSeriesWindow(q);
      const echo = { from: w.from, to: w.to, interval: w.interval };
      const body = await answers(`${id}:${JSON.stringify(echo)}`, 60_000, async () => ({
        query: echo,
        ...withBasis(await build(w), id, { basis }),
        asOf: nowSec(),
      }));
      setCache(c, "series");
      return c.json(body);
    });
  }

  return app;
}
