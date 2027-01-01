import {
  DAY_SECONDS,
  EXCHANGES,
  EXCHANGE_SORTS,
  MINING_POOL_IDS,
  parseUtcDayStart,
  PLOT_EPOCH_DAY,
  POOL_SORTS,
  TABLE_KINDS,
  TABLE_ORDERS,
  TABLE_RANGES,
  utcDayFromSeconds,
  type TableKind,
  type TableRange,
  type TableRequest,
  type TableWindow,
} from "@/domain";
import { LARGEST_MAX, LARGEST_MEASURES } from "@/domain/day-facts";
import { isOneOf, orList } from "./json";
import { isTableRefusal, type TableRefusal, type TableRefusalReason } from "./table-refusal";

/**
 * `make_table`'s arguments, validated. An argument a table does not take is refused by name rather
 * than ignored, because a table shown without it would answer a different question.
 */

const DEFAULT_TABLE_ROWS = 10;
export const MAX_ONLY = 8;

const KEYS: Readonly<Record<TableKind, readonly string[]>> = {
  exchanges: ["table", "range", "from", "to", "sort", "order", "only"],
  "mining-pools": ["table", "range", "sort", "order", "only"],
  "largest-transactions": ["table", "range", "from", "to", "by", "rows", "order"],
};

export const TABLE_RANGE_DAYS: Readonly<Record<Exclude<TableRange, "all">, number>> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "1y": 365,
};

const refuse = (
  reason: TableRefusalReason,
  message: string,
  closest?: Record<string, unknown>,
): TableRefusal => (closest === undefined ? { reason, message } : { reason, message, closest });

export function parseTableArgs(
  args: Record<string, unknown>,
  nowMs: number,
): TableRequest | TableRefusal {
  const table = args.table;
  if (typeof table !== "string" || !isOneOf(TABLE_KINDS, table)) {
    return refuse("bad-parameter", `table must be ${orList(TABLE_KINDS)}`);
  }
  const extra = Object.keys(args).filter((k) => !KEYS[table].includes(k));
  if (extra.length > 0) {
    const calendar = table === "mining-pools" && extra.some((k) => k === "from" || k === "to");
    return refuse(
      "bad-parameter",
      calendar
        ? `mining-pools takes range (${orList(TABLE_RANGES)}), not from or to: for a calendar month use chain_activity 'mining-pools' with groupBy 'month' and the same from/to, and answer in words`
        : `${table} does not take ${orList(extra)}: it takes ${orList(KEYS[table])}`,
    );
  }

  const order = pick(args.order, "order", TABLE_ORDERS, "highest");
  if (typeof order !== "string") return order;

  if (table === "mining-pools") {
    const range = pick(args.range, "range", TABLE_RANGES, "30d");
    if (typeof range !== "string") return range;
    const sort = pick(args.sort, "sort", POOL_SORTS, "blocks");
    if (typeof sort !== "string") return sort;
    const only = parseOnly(args.only, MINING_POOL_IDS);
    if (only !== null && "reason" in only) return only;
    return { table, ...trailing(range, nowMs), range, sort, order, only };
  }

  const window = parseWindow(args, table, nowMs);
  if (isTableRefusal(window)) return window;

  if (table === "exchanges") {
    const sort = pick(args.sort, "sort", EXCHANGE_SORTS, "held");
    if (typeof sort !== "string") return sort;
    if (sort === "change" && window.range === "all") {
      return refuse(
        "window",
        "most exchanges cannot be seen since launch, so they have no change over all of history: rank the change over a shorter window",
        { table, range: "1y", sort, order },
      );
    }
    const only = parseOnly(args.only, EXCHANGES);
    if (only !== null && "reason" in only) return only;
    return { table, ...window, sort, order, only };
  }

  if (order === "lowest") {
    return refuse(
      "bad-parameter",
      "largest-transactions is always largest first: the smallest amounts are not ranked here",
    );
  }
  if (args.by === undefined) {
    return refuse("bad-parameter", `largest-transactions needs by: ${orList(LARGEST_MEASURES)}`);
  }
  const by = pick(args.by, "by", LARGEST_MEASURES, "transparent");
  if (typeof by !== "string") return by;
  const rows = args.rows ?? DEFAULT_TABLE_ROWS;
  if (typeof rows !== "number" || !Number.isInteger(rows) || rows < 1 || rows > LARGEST_MAX) {
    return refuse("bad-parameter", `rows must be a whole number from 1 to ${LARGEST_MAX}`);
  }
  return { table, ...window, by, rows };
}

function pick<T extends string>(
  value: unknown,
  key: string,
  values: readonly T[],
  fallback: T,
): T | TableRefusal {
  if (value === undefined) return fallback;
  return typeof value === "string" && isOneOf(values, value)
    ? value
    : refuse("bad-parameter", `${key} must be ${orList(values)}`);
}

function parseOnly<T extends string>(raw: unknown, ids: readonly T[]): T[] | null | TableRefusal {
  if (raw === undefined) return null;
  const listed = Array.isArray(raw)
    ? raw.filter((v): v is T => typeof v === "string" && isOneOf(ids, v))
    : [];
  if (!Array.isArray(raw) || raw.length === 0 || listed.length !== raw.length) {
    return refuse("bad-parameter", `only must be a list from ${orList(ids)}`);
  }
  const only = ids.filter((id) => listed.includes(id));
  return only.length > MAX_ONLY
    ? refuse("bad-parameter", `only takes at most ${MAX_ONLY}: omit it for all of them`)
    : only;
}

const todayStart = (nowMs: number) => Math.floor(nowMs / 1000 / DAY_SECONDS) * DAY_SECONDS;

/** N UTC days counting today, as the mining pools and the rich list count them. */
function trailing(range: TableRange, nowMs: number): TableWindow {
  const from =
    range === "all"
      ? null
      : utcDayFromSeconds(todayStart(nowMs) - (TABLE_RANGE_DAYS[range] - 1) * DAY_SECONDS);
  return { range, from, to: null };
}

function parseWindow(
  args: Record<string, unknown>,
  table: "exchanges" | "largest-transactions",
  nowMs: number,
): TableWindow | TableRefusal {
  if (args.range !== undefined) {
    if (args.from !== undefined || args.to !== undefined) {
      return refuse("bad-parameter", "use range or from/to, never both");
    }
    const range = pick(args.range, "range", TABLE_RANGES, "30d");
    return typeof range === "string" ? trailing(range, nowMs) : range;
  }
  if (args.from === undefined) {
    if (args.to !== undefined) return refuse("bad-parameter", "to needs a from");
    // No default for the largest: "the largest ever" and "the largest this month" are both natural,
    // and a silent month would answer the first with the second.
    return table === "exchanges"
      ? trailing("30d", nowMs)
      : refuse("bad-parameter", "largest-transactions needs range (all for ever) or from");
  }
  const from = dayStart(args.from);
  const to = args.to === undefined ? null : dayStart(args.to);
  if (from === null || (args.to !== undefined && to === null)) {
    return refuse("bad-parameter", "from and to must be real UTC days as YYYY-MM-DD");
  }
  const today = todayStart(nowMs);
  if (from < parseUtcDayStart(PLOT_EPOCH_DAY)!) {
    return refuse("window", `Zcash launched on ${PLOT_EPOCH_DAY}: from must not be before it`);
  }
  if (from > today) return refuse("window", "that window is in the future: nothing is there yet");
  if (to !== null && to <= from) {
    return refuse("window", "to must be after from, and it is exclusive");
  }
  if (to !== null && to > today + DAY_SECONDS) {
    return refuse("window", "to must not be in the future: omit it to run to today", {
      ...args,
      to: undefined,
    });
  }
  return {
    range: null,
    from: utcDayFromSeconds(from),
    // An end of tomorrow is today, so far: the same window as no end at all.
    to: to === null || to > today ? null : utcDayFromSeconds(to),
  };
}

const dayStart = (value: unknown): number | null =>
  typeof value === "string" ? parseUtcDayStart(value.trim()) : null;
