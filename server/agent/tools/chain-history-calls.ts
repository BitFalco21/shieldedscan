import { LARGEST_MAX, LARGEST_MEASURES } from "@/domain/day-facts";
import {
  V1_ANALYTICS_BLOCKS_PATH,
  V1_LARGEST_PATH,
  V1_OUTPUT_TYPES_PATH,
  V1_TX_VERSIONS_PATH,
  parseBlocksWindow,
} from "../../v1/day-facts";
import { V1_RICH_LIST_MONTHS_PATH } from "../../v1/rich-list-months";
import { MAX_DAY_BUCKETS, ParamError } from "../../v1/params";
import { type ToolArgs, windowDays } from "./args";
import {
  compactBlocks,
  compactHolders,
  compactKinds,
  compactLargest,
  compactTopHolders,
} from "./chain-history-shape";
import {
  CHAIN_HISTORY_GROUP_BY,
  CHAIN_HISTORY_MODES,
  DEFAULT_LARGEST_ROWS,
  HISTORY_BLOCKS_NOTE,
  HISTORY_HOLDERS_NOTE,
  HISTORY_LARGEST_NOTE,
  HISTORY_OUTPUT_TYPES_NOTE,
  HISTORY_TOP_HOLDERS_NOTE,
  HISTORY_VERSIONS_NOTE,
  MAX_LAST_HOURS,
} from "./chain-history-specs";
import { isOneOf, orList } from "./json";
import type { ToolCall } from "./types";

type Edges = Record<"from" | "to", string | null>;

const NOT_APPLIED =
  "THIS READ CANNOT BE USED: the API did not apply the window or measure that was asked for, so these figures answer a different question. Say the figure could not be read, give no number in its place, and do not describe this as a privacy property of Zcash.";

/** Why the payload answers another question than `asked`, or null: every route echoes its query. */
const verifyEcho =
  (asked: Record<string, unknown>) =>
  (payload: unknown): string | null => {
    const q = (payload as { query?: unknown } | null)?.query;
    if (typeof q !== "object" || q === null) return NOT_APPLIED;
    const same = Object.entries(asked).every(
      ([k, v]) => ((q as Record<string, unknown>)[k] ?? null) === v,
    );
    return same ? null : NOT_APPLIED;
  };

const minute = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

/** `/v1`'s own path for one `chain_history` call, or what is wrong with it. */
export function chainHistoryCalls(args: ToolArgs, nowMs: number): ToolCall[] | string {
  const { str, int } = args;
  const mode = str("mode");
  if (mode === null || !isOneOf(CHAIN_HISTORY_MODES, mode)) {
    return `mode must be ${orList(CHAIN_HISTORY_MODES)}`;
  }
  const groupBy = str("groupBy") ?? "none";
  if (!isOneOf(CHAIN_HISTORY_GROUP_BY, groupBy)) {
    return `groupBy must be ${orList(CHAIN_HISTORY_GROUP_BY)}`;
  }
  if (mode !== "blocks" && groupBy === "hour") {
    return "only 'blocks' goes below a day: use groupBy day or month";
  }
  const read = (path: string, asked: Record<string, unknown>, aggregate: object): ToolCall[] => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(asked)) if (v !== null) query.set(k, String(v));
    return [
      {
        path: `${path}?${query.toString()}`,
        surface: "v1",
        aggregate: {
          note: "",
          emptyIsAnAnswer: true,
          verify: verifyEcho(asked),
          ...aggregate,
        },
      },
    ];
  };

  if (mode === "blocks") {
    const edges = blocksEdges(args, nowMs);
    if (typeof edges === "string") return edges;
    const q = Object.fromEntries(Object.entries(edges).filter(([, v]) => v !== null)) as Record<
      string,
      string
    >;
    let interval: string;
    try {
      interval = parseBlocksWindow(groupBy === "none" ? q : { ...q, interval: groupBy }).interval;
    } catch (err) {
      if (err instanceof ParamError) return err.message.replace("interval=", "groupBy ");
      throw err;
    }
    return read(
      V1_ANALYTICS_BLOCKS_PATH,
      { ...edges, interval },
      {
        note: HISTORY_BLOCKS_NOTE,
        enrich: (payload: unknown) => compactBlocks(payload, groupBy !== "none"),
      },
    );
  }

  if (args.raw.lastHours !== undefined)
    return "lastHours is for 'blocks': use lastDays, or from/to";
  if (mode === "top-holders") {
    const month = str("month");
    if (month === null || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return "'top-holders' needs month, a finished month as YYYY-MM; for the list now use explorer_insights 'holder-distribution'";
    }
    if (month < "2016-10" || month >= new Date(nowMs).toISOString().slice(0, 7)) {
      return "month must be a finished month since 2016-10; for the list now use explorer_insights 'holder-distribution'";
    }
    const limit = args.raw.limit === undefined ? 10 : int("limit");
    if (limit === null || limit < 1 || limit > LARGEST_MAX) {
      return `limit must be between 1 and ${LARGEST_MAX}`;
    }
    const [call] = read(
      `${V1_RICH_LIST_MONTHS_PATH}/${month}`,
      { limit },
      {
        note: HISTORY_TOP_HOLDERS_NOTE,
        verify: verifyEcho({ month, limit }),
        enrich: compactTopHolders,
      },
    );
    return [call!];
  }
  const days = windowDays(args, nowMs);
  if (typeof days === "string") return days;
  if (mode === "holders") {
    if (groupBy !== "none") return "'holders' is always by month: leave groupBy out";
    return read(V1_RICH_LIST_MONTHS_PATH, days, {
      note: HISTORY_HOLDERS_NOTE,
      enrich: compactHolders,
    });
  }

  if (mode === "largest") {
    if (groupBy !== "none") return "'largest' ranks one window: ask for each period on its own";
    const by = str("by") ?? "transparent";
    if (!isOneOf(LARGEST_MEASURES, by)) return `by must be ${orList(LARGEST_MEASURES)}`;
    const limit = args.raw.limit === undefined ? DEFAULT_LARGEST_ROWS : int("limit");
    if (limit === null || limit < 1 || limit > LARGEST_MAX) {
      return `limit must be between 1 and ${LARGEST_MAX}`;
    }
    return read(
      V1_LARGEST_PATH,
      { by, ...days, limit },
      { note: HISTORY_LARGEST_NOTE, enrich: compactLargest },
    );
  }

  const interval = groupBy === "day" ? "day" : "month";
  if (interval === "day") {
    const span =
      days.from === null || days.to === null
        ? Infinity
        : (Date.parse(days.to) - Date.parse(days.from)) / 86_400_000;
    if (span > MAX_DAY_BUCKETS) {
      return `groupBy day needs a window of at most ${MAX_DAY_BUCKETS} days: pass from and to, or lastDays`;
    }
  }
  const grouped = groupBy !== "none";
  return mode === "versions"
    ? read(
        V1_TX_VERSIONS_PATH,
        { ...days, interval },
        {
          note: HISTORY_VERSIONS_NOTE,
          enrich: (p: unknown) => compactKinds(p, "versions", "transactions", grouped),
        },
      )
    : read(
        V1_OUTPUT_TYPES_PATH,
        { ...days, interval },
        {
          note: HISTORY_OUTPUT_TYPES_NOTE,
          enrich: (p: unknown) => compactKinds(p, "types", "outputs", grouped),
        },
      );
}

/** A 'blocks' window: whole days, minutes as asked, or the last hours up to this minute. */
function blocksEdges(args: ToolArgs, nowMs: number): Edges | string {
  const { str, int, raw } = args;
  if (raw.lastHours !== undefined) {
    const hours = int("lastHours");
    if (hours === null || hours < 1 || hours > MAX_LAST_HOURS) {
      return `lastHours must be a whole number between 1 and ${MAX_LAST_HOURS}; for longer use lastDays`;
    }
    if (str("from") !== null || str("to") !== null || raw.lastDays !== undefined) {
      return "use lastHours, lastDays OR from/to, never two of them: they would name two different periods";
    }
    const to = Math.floor(nowMs / 60_000) * 60_000;
    return { from: minute(to - hours * 3_600_000), to: minute(to) };
  }
  const timed = [str("from"), str("to")].some((v) => v !== null && v.includes("T"));
  if (!timed) return windowDays(args, nowMs);
  if (raw.lastDays !== undefined) {
    return "use lastDays for a trailing window OR from/to for an absolute one, never both";
  }
  return { from: str("from"), to: str("to") };
}
