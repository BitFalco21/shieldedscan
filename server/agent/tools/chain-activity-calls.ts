import {
  type ChainWindowMeasure,
  EXCHANGES,
  MINING_POOLS,
  POOL_MIGRATION_DESTINATIONS,
  POOL_MIGRATION_SOURCES,
  POOL_NAMES,
} from "@/domain";
import { USD } from "../../fx-rates";
import { MINERS_MAX_LIMIT, V1_MINERS_PATH } from "../../v1/miners";
import {
  V1_BLOCK_ARRIVAL_PATH,
  V1_MINING_POOL_SERIES_PATH,
  V1_MINING_POOLS_PATH,
  V1_NSM_PATH,
} from "../../v1/mining-pools";
import { MAX_DAY_BUCKETS } from "../../v1/params";
import { V1_TRANSPARENT_PATH } from "../../v1/transparent-series";
import { V1_FEE_CONVENTION_PATH } from "../../v1/fee-convention";
import { compactFeeConvention } from "./fee-convention-shape";
import { V1_MEMPOOL_WAITS_PATH } from "../../v1/mempool-waits";
import { compactMempoolWaits } from "./mempool-waits-shape";
import { V1_COIN_AGE_PATH } from "../../v1/coin-age";
import { V1_COIN_AGE_SPENT_PATH } from "../../v1/coin-age-spent";
import { V1_EXCHANGE_FLOWS_PATH, V1_EXCHANGE_MOVEMENTS_PATH } from "../../v1/exchange-flows";
import { V1_EXCHANGE_RESERVES_PATH } from "../../v1/exchange-reserves";
import { type ToolArgs, windowDays } from "./args";
import { FEES_KINDS, compactFees, feesWithoutPeriods, type FeesKind } from "./fees-shape";
import {
  compactBlockArrival,
  compactCoinAge,
  compactCoinAgeSpent,
  compactMiningSeries,
  priorPeriodStart,
  withMinerMiningPools,
  withSubsidy,
  withoutBasis,
  withoutPoints,
  withPoolBalanceChanges,
  withPoolCountReason,
  withRanking,
  withThroughput,
  withAddressRows,
  withLastReservePoint,
  withoutFlowPoints,
} from "./enrich";
import { isOneOf, orList } from "./json";
import {
  CHAIN_WINDOW_FLOOR_NOTE,
  COIN_AGE_NOTE,
  COIN_AGE_SPENT_NOTE,
  CHAIN_WINDOW_MIGRATION_FILTER_NOTE,
  CHAIN_WINDOW_NOTE,
  CHAIN_WINDOW_RANKED_NOTE,
  BLOCK_ARRIVAL_NOTE,
  EXCHANGE_FLOWS_NOTE,
  EXCHANGE_RESERVES_NOTE,
  FEE_CONVENTION_NOTE,
  FEES_NOTE,
  MEMPOOL_WAITS_NOTE,
  MINERS_NOTE,
  MINING_POOLS_NOTE,
  NSM_NOTE,
  POOL_BALANCES_NOTE,
  POOL_USAGE_NOTE,
  RECENT_NOTE,
  TRANSPARENT_NOTE,
} from "./notes";
import {
  CHAIN_ACTIVITY_MODES,
  CHAIN_WINDOW_PATH,
  V1_FEES_PATH,
  type ChainActivityMode,
  DEFAULT_MINER_ROWS,
  DEFAULT_POOL_BLOCK_ROWS,
  DEFAULT_RECENT_ROWS,
  DEFAULT_WINDOW_TOP,
  MAX_MINER_ROWS,
  MAX_POOL_BLOCK_ROWS,
  MINING_WINDOW_DAYS,
  MAX_RECENT_ROWS,
  MAX_WINDOW_FLOOR,
  MAX_WINDOW_TOP,
  RANK_ORDERS,
  RECENT_BLOCKS_PATH,
  RECENT_TRANSACTIONS_PATH,
  RECENT_TX_KINDS,
  TRANSPARENT_MEASURES,
  WINDOW_GROUP_BY,
  WINDOW_MEASURES,
} from "./specs";
import type { ToolCall } from "./types";
import {
  verifyCoinAgeEcho,
  verifyMinersEcho,
  verifyMiningEcho,
  verifyExchangeMovementsEcho,
  verifyExchangeReservesEcho,
  verifyFeeConventionEcho,
  verifySeriesEcho,
  verifyTransparentEcho,
  verifyWindowEcho,
} from "./verify";

const FEES_KIND_NAMES = Object.keys(FEES_KINDS) as FeesKind[];
/** Days of fees that fit one answer with all three kinds; past it, one kind at a time. */
const FEES_DAYS_ALL_KINDS = 92;

/** The whole months nearest a window, ready to pass, or null when it holds none. */
function wholeMonthsOf(days: { from: string | null; to: string | null }): string | null {
  if (days.from === null || days.to === null) return null;
  const [from, to] = [`${days.from.slice(0, 7)}-01`, `${days.to.slice(0, 7)}-01`];
  return from === to ? null : `from ${from} to ${to}`;
}

/** The first day of the month a year before `nowMs`: twelve month-ends and the newest block. */
export function coinAgeDefaultFrom(nowMs: number): string {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), 1)).toISOString().slice(0, 10);
}

/**
 * The `chain_activity` tool's modes.
 *
 * They dispatch at different surfaces. `window` reads the private `/chain/analytics/window`, an
 * aggregate this explorer derives from its own index. The `recent-*` modes read `/v1`, because a list
 * of blocks or transactions is entity detail whose shielded nulls must arrive labelled with their
 * `unknowns` reason rather than as bare nulls a model might read as zero.
 */
export function chainActivityCalls(
  args: ToolArgs,
  nowMs: number,
  currency: string,
): ToolCall[] | string {
  const { str, int, num } = args;
  const mode = str("mode");
  if (mode === null || !isOneOf(CHAIN_ACTIVITY_MODES, mode)) {
    return `mode must be one of ${CHAIN_ACTIVITY_MODES.join(", ")}`;
  }

  switch (mode as ChainActivityMode) {
    case "window": {
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) {
        return `groupBy must be one of ${WINDOW_GROUP_BY.join(", ")}`;
      }

      const sort = str("sort");
      if (sort !== null && Object.hasOwn(TRANSPARENT_MEASURES, sort)) {
        return `${sort} is a ranking of mode 'transparent', not 'window'`;
      }
      if (sort !== null && !WINDOW_MEASURES.includes(sort as ChainWindowMeasure)) {
        return `sort must be one of ${WINDOW_MEASURES.join(", ")}`;
      }
      const order = str("order") ?? "highest";
      if (!isOneOf(RANK_ORDERS, order)) {
        return `order must be ${orList(RANK_ORDERS)}`;
      }
      // A ranking needs something to rank. Grouped `none` is one bucket covering the whole window, so
      // sorting it would return that bucket and call it the busiest day. An error the model can correct is
      // better than a well-formed answer to a question nobody asked.
      if (sort !== null && groupBy === "none") {
        return `sort needs groupBy day or month — ranking one bucket that covers the whole window would report the window itself as the top period`;
      }
      const top = int("top") ?? DEFAULT_WINDOW_TOP;
      if (top < 1 || top > MAX_WINDOW_TOP) {
        return `top must be between 1 and ${MAX_WINDOW_TOP}`;
      }

      // The value floors. Rejected here rather than dropped: the route treats a malformed number as "no
      // floor", right for a hand-edited URL but wrong for a model, which would then describe an
      // unthresholded count as a thresholded one. Both may be given and both then bind.
      const floors: Record<"minValue" | "minZec", number | null> = { minValue: null, minZec: null };
      for (const key of ["minValue", "minZec"] as const) {
        if (args.raw[key] === undefined) continue;
        const value = num(key);
        if (value === null || !(value > 0) || value > MAX_WINDOW_FLOOR) {
          return `${key} must be a positive number below ${MAX_WINDOW_FLOOR}`;
        }
        floors[key] = value;
      }
      const thresholded = floors.minValue !== null || floors.minZec !== null;

      // The migration pair filter, rejected rather than dropped for the floors' reason: the route reads an
      // unrecognised pool as "no filter", and the model would describe the whole matrix as one pair's.
      const migrationFrom = str("migrationFrom");
      if (migrationFrom !== null && !isOneOf(POOL_MIGRATION_SOURCES, migrationFrom)) {
        return `migrationFrom must be one of ${POOL_MIGRATION_SOURCES.join(", ")}`;
      }
      const migrationTo = str("migrationTo");
      if (migrationTo !== null && !isOneOf(POOL_MIGRATION_DESTINATIONS, migrationTo)) {
        return `migrationTo must be one of ${POOL_MIGRATION_DESTINATIONS.join(", ")}`;
      }
      if (migrationFrom !== null && migrationFrom === migrationTo) {
        return `a pool never migrates into itself — migrationFrom and migrationTo must differ`;
      }
      const migrationFiltered = migrationFrom !== null || migrationTo !== null;

      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("groupBy", groupBy);
      // The migration matrix is priced day by day, so the currency has to reach the SQL: an all-time total
      // converted at one rate is fiction across a span where ZEC moved tenfold. Omitted for USD so an
      // unfiltered request stays byte-identical and shares one cache key.
      if (currency !== USD) query.set("currency", currency);
      if (floors.minValue !== null) query.set("minValue", String(floors.minValue));
      if (floors.minZec !== null) query.set("minZec", String(floors.minZec));
      if (migrationFrom !== null) query.set("migrationSource", migrationFrom);
      if (migrationTo !== null) query.set("migrationDestination", migrationTo);
      const measure = sort as ChainWindowMeasure | null;
      return [
        {
          path: `${CHAIN_WINDOW_PATH}?${query.toString()}`,
          surface: "chain",
          aggregate: {
            // The two notes are alternatives, never both: the base note says `groups` is ordered oldest first,
            // which a ranking makes false. The floor caveat is appended rather than replacing either, since a
            // threshold makes nothing in the base note false; conditional to keep every payload short.
            note:
              (measure === null ? CHAIN_WINDOW_NOTE : CHAIN_WINDOW_RANKED_NOTE) +
              (thresholded ? CHAIN_WINDOW_FLOOR_NOTE : "") +
              (migrationFiltered ? CHAIN_WINDOW_MIGRATION_FILTER_NOTE : ""),
            // A window that matched nothing is a measurement ("no transactions that day"); reporting it as an
            // outage would refuse a question the index answers exactly. A whole series defaults the other way,
            // since `[]` there would claim Zcash never shielded anything.
            emptyIsAnAnswer: true,
            // Throughput first, so a ranked row still carries its own rate; the ranking then chooses which rows
            // survive. Both run before `capSeries`, so a ranking is a fact about the whole window.
            enrich: (payload) => {
              const withRate = withPoolCountReason(withThroughput(payload, nowMs));
              return measure === null
                ? withRate
                : withRanking(withRate, measure, order as "highest" | "lowest", top);
            },
            verify: (payload) =>
              verifyWindowEcho(payload, days, floors, currency, {
                source: migrationFrom,
                destination: migrationTo,
              }),
          },
        },
      ];
    }
    case "recent-blocks": {
      const limit = int("limit") ?? DEFAULT_RECENT_ROWS;
      if (limit < 1 || limit > MAX_RECENT_ROWS) {
        return `limit must be between 1 and ${MAX_RECENT_ROWS}`;
      }
      return [
        {
          path: `${RECENT_BLOCKS_PATH}?limit=${limit}`,
          surface: "v1",
          aggregate: {
            note: RECENT_NOTE,
            emptyIsAnAnswer: true,
            enrich: (payload) => withSubsidy(withMinerMiningPools(payload)),
          },
        },
      ];
    }
    case "recent-transactions": {
      const limit = int("limit") ?? DEFAULT_RECENT_ROWS;
      if (limit < 1 || limit > MAX_RECENT_ROWS) {
        return `limit must be between 1 and ${MAX_RECENT_ROWS}`;
      }
      const kind = str("kind") ?? "all";
      if (!isOneOf(RECENT_TX_KINDS, kind)) {
        // An error rather than degrading to "all": a degraded filter would hand the model every transaction
        // on the chain under a heading naming one kind.
        return `kind must be one of ${RECENT_TX_KINDS.join(", ")}`;
      }
      const query = new URLSearchParams({ limit: String(limit) });
      // Omitted for "all" so an unfiltered request stays byte-identical and shares one cache key.
      if (kind !== "all") query.set("kind", kind);
      return [
        {
          path: `${RECENT_TRANSACTIONS_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: { note: RECENT_NOTE, emptyIsAnAnswer: true },
        },
      ];
    }
    case "miners": {
      // The public `/v1/analytics/miners`, read exactly as a stranger with curl reads it.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const limit = int("limit") ?? DEFAULT_MINER_ROWS;
      if (limit < 1 || limit > Math.min(MAX_MINER_ROWS, MINERS_MAX_LIMIT)) {
        return `limit must be between 1 and ${MAX_MINER_ROWS}`;
      }
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("limit", String(limit));
      return [
        {
          path: `${V1_MINERS_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: MINERS_NOTE,
            // A window in which nothing was mined is a measurement, not a failed read.
            emptyIsAnAnswer: true,
            verify: (payload) => verifyMinersEcho(payload, days, limit),
          },
        },
      ];
    }
    case "transparent": {
      // The public `/v1/analytics/transparent`, read exactly as a stranger with curl reads it.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) {
        return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      }
      // The endpoint always carries the window's totals; a month grain keeps the points few.
      const interval = groupBy === "day" ? "day" : "month";
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      const sort = str("sort");
      if (sort !== null) {
        const field = TRANSPARENT_MEASURES[sort];
        if (field === undefined) {
          return `sort for 'transparent' must be one of ${Object.keys(TRANSPARENT_MEASURES).join(", ")}`;
        }
        if (groupBy === "none") {
          return `sort needs groupBy day or month — ranking one bucket that covers the whole window would report the window itself as the top period`;
        }
        const order = str("order") ?? "highest";
        if (!isOneOf(RANK_ORDERS, order)) return `order must be ${orList(RANK_ORDERS)}`;
        const top = int("top") ?? DEFAULT_WINDOW_TOP;
        if (top < 1 || top > MAX_WINDOW_TOP) return `top must be between 1 and ${MAX_WINDOW_TOP}`;
        // Ranked by the endpoint over EVERY period, before any display trim.
        query.set("sort", field);
        query.set("order", order === "lowest" ? "asc" : "desc");
        query.set("top", String(top));
      }
      return [
        {
          path: `${V1_TRANSPARENT_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: TRANSPARENT_NOTE,
            emptyIsAnAnswer: true,
            verify: (payload) => verifyTransparentEcho(payload, days, interval),
          },
        },
      ];
    }
    case "coin-age": {
      // The public `/v1/analytics/coin-age`. Without a window only the last year of month-ends
      // comes back beside the newest block: a decade of nine bands is long to read for "now".
      // `allTime` asks for every month-end, so it sends no edge at all.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const allTime = args.flag("allTime");
      if (allTime && (days.from !== null || days.to !== null)) {
        return "pass allTime or a window (from/to or lastDays), not both";
      }
      const window =
        days.from === null && days.to === null
          ? { from: allTime ? null : coinAgeDefaultFrom(nowMs), to: null }
          : days;
      const query = new URLSearchParams();
      if (window.from !== null) query.set("from", window.from);
      if (window.to !== null) query.set("to", window.to);
      const qs = query.toString();
      return [
        {
          path: qs === "" ? V1_COIN_AGE_PATH : `${V1_COIN_AGE_PATH}?${qs}`,
          surface: "v1",
          aggregate: {
            note: COIN_AGE_NOTE,
            enrich: compactCoinAge,
            verify: (payload) => verifyCoinAgeEcho(payload, window),
          },
        },
      ];
    }
    case "old-coins-spent": {
      // The public `/v1/analytics/coin-age/spent`. Without a window, all of history by month; a
      // grouping keeps each period, and per day needs a window of at most a year (the API's rule).
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      if (groupBy === "day") {
        const span =
          days.from === null || days.to === null
            ? Infinity
            : (Date.parse(`${days.to}T00:00:00Z`) - Date.parse(`${days.from}T00:00:00Z`)) /
              86_400_000;
        if (span > MAX_DAY_BUCKETS) {
          return `per-day old coins spent needs a window of at most ${MAX_DAY_BUCKETS} days: pass from/to or lastDays, or use groupBy month`;
        }
      }
      if (str("sort") !== null) {
        return "sort ranks 'window' and 'transparent' only; for old-coins-spent use groupBy day or month, whose payload names the largest and smallest period";
      }
      const interval = groupBy === "day" ? "day" : "month";
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      return [
        {
          path: `${V1_COIN_AGE_SPENT_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: COIN_AGE_SPENT_NOTE,
            emptyIsAnAnswer: true,
            enrich: compactCoinAgeSpent(groupBy !== "none"),
            verify: (payload) => verifySeriesEcho(payload, days, interval, null),
          },
        },
      ];
    }
    case "fee-convention": {
      // The public `/v1/analytics/fee-convention`. Ungrouped, the totals alone travel; grouped, one
      // kind at a time, so a month of history for every kind never rides in one payload.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) {
        return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      }
      const kindArg = str("kind");
      const kind =
        kindArg === null || kindArg === "all"
          ? null
          : kindArg === "shielded"
            ? "fully-shielded"
            : kindArg === "transparent" || kindArg === "mixed"
              ? kindArg
              : undefined;
      if (kind === undefined) {
        return "kind for 'fee-convention' must be transparent, mixed or shielded (fully shielded); for one direction of mixed, ask for mixed and read its byDirection";
      }
      if (groupBy !== "none" && kind === null) {
        return "per-period fee-convention figures need one kind: pass kind, and call again for another. Without a grouping, all three kinds come back together.";
      }
      const interval = groupBy === "day" ? "day" : "month";
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      if (kind !== null) query.set("kind", kind);
      return [
        {
          path: `${V1_FEE_CONVENTION_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: FEE_CONVENTION_NOTE,
            emptyIsAnAnswer: true,
            verify: (payload) => verifyFeeConventionEcho(payload, days, interval, kind),
            enrich: (payload) => compactFeeConvention(payload, groupBy !== "none"),
          },
        },
      ];
    }
    case "mempool-waits": {
      // The public `/v1/mempool/waits`. With no window it answers the last seven complete days.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) {
        return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      }
      const interval = groupBy === "day" ? "day" : "month";
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      return [
        {
          path: `${V1_MEMPOOL_WAITS_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: MEMPOOL_WAITS_NOTE,
            emptyIsAnAnswer: true,
            verify: (payload) => verifySeriesEcho(payload, days, interval, null),
            enrich: (payload) => compactMempoolWaits(payload, groupBy !== "none"),
          },
        },
      ];
    }
    case "fees": {
      // The public `/v1/analytics/fees`. A percentile belongs to its own whole period, so there is
      // no ungrouped answer, and a month is given only when the window holds all of it.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const asked = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, asked)) return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      const kind = str("kind") ?? "all";
      if (kind !== "all" && !isOneOf(FEES_KIND_NAMES, kind)) {
        return `kind for 'fees' must be ${orList(FEES_KIND_NAMES)} (shielded is fully shielded)`;
      }
      const wholeMonths = [days.from, days.to].every((d) => d === null || d.endsWith("-01"));
      const interval = asked === "day" || (asked === "none" && !wholeMonths) ? "day" : "month";
      const months = wholeMonthsOf(days);
      if (interval === "month" && !wholeMonths) {
        return `a month's fee percentiles cover the whole month: pass ${months ?? "from and to on the 1st of a month"}, or groupBy 'day'`;
      }
      if (interval === "day") {
        const span =
          days.from === null || days.to === null
            ? Infinity
            : (Date.parse(days.to) - Date.parse(days.from)) / 86_400_000;
        if (span > MAX_DAY_BUCKETS) {
          return `per-day fees need a window of at most ${MAX_DAY_BUCKETS} days: pass from and to, or lastDays; for longer, whole months with groupBy 'month'`;
        }
        if (span > FEES_DAYS_ALL_KINDS && kind === "all") {
          return `more than ${FEES_DAYS_ALL_KINDS} days of fees are read by month: pass groupBy 'month' with ${months ?? "from and to on the 1st of a month"}. Per day only if days were asked for, one kind at a time.`;
        }
      }
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      return [
        {
          path: `${V1_FEES_PATH}?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: FEES_NOTE,
            enrich: (payload) => compactFees(payload, kind === "all" ? null : kind),
            verify: (payload) =>
              verifySeriesEcho(payload, days, interval, null) ?? feesWithoutPeriods(payload),
          },
        },
      ];
    }
    case "pools": {
      // The public `/v1/analytics/pool-usage`. It carries per-period points whatever is asked, so an
      // ungrouped call keeps only the totals, and a grouped one takes a single pool: four pools' nested
      // counts for every month of history would be ~150 KB, read twice per turn.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) {
        return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      }
      const poolName = str("pool");
      if (poolName !== null && !isOneOf(POOL_NAMES, poolName)) {
        return `pool must be one of ${POOL_NAMES.join(", ")}`;
      }
      if (groupBy !== "none" && poolName === null) {
        return `per-period pool usage needs one pool: pass pool, and call again for another pool. Without a grouping, all four pools come back together.`;
      }
      const interval = groupBy === "day" ? "day" : "month";
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      if (poolName !== null) query.set("pool", poolName);
      return [
        {
          path: `/v1/analytics/pool-usage?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: POOL_USAGE_NOTE,
            emptyIsAnAnswer: true,
            verify: (payload) => verifySeriesEcho(payload, days, interval, poolName),
            ...(groupBy === "none" ? { enrich: withoutPoints } : {}),
          },
        },
      ];
    }
    case "mining-pools": {
      // The public `/v1/analytics/mining-pools` routes: the `/miners` page by reviewed pool. Their
      // windows are the page's trailing 7, 30, 90 or 365 days or all of history, and its monthly
      // series; from/to picks whole months of that series, and is refused anywhere else with the
      // call that answers it rather than silently narrowed.
      const id = str("miningPool");
      if (id !== null && !Object.hasOwn(MINING_POOLS, id)) {
        return `miningPool must be one of ${Object.keys(MINING_POOLS).join(", ")}`;
      }
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      if (groupBy !== "none") {
        if (args.raw.lastDays !== undefined) {
          return `the per-period series covers every month since 2016 (day: one pool's trailing year) — omit lastDays`;
        }
        if (groupBy === "day" && id === null) {
          return `a daily series takes one pool: pass miningPool, and call again for another`;
        }
        const months = groupBy === "month" ? wholeMonths(args, nowMs) : null;
        if (typeof months === "string") return months;
        if (groupBy === "day" && hasDays(args)) {
          return `the daily series is one pool's trailing year and takes no from/to; for named months use groupBy 'month' with them`;
        }
        const query = new URLSearchParams({ interval: groupBy });
        if (id !== null) query.set("pool", id);
        return [
          {
            path: `${V1_MINING_POOL_SERIES_PATH}?${query.toString()}`,
            surface: "v1",
            aggregate: {
              note: MINING_POOLS_NOTE,
              emptyIsAnAnswer: true,
              enrich: (payload) => compactMiningSeries(payload, months),
              verify: (payload) => verifyMiningEcho(payload, { interval: groupBy, pool: id }),
            },
          },
        ];
      }
      const asked = miningWindow(args, "mining-pools");
      if (typeof asked === "string") return asked;
      const { window } = asked;
      if (id === null) {
        return [
          {
            path: `${V1_MINING_POOLS_PATH}?window=${window}`,
            surface: "v1",
            aggregate: {
              note: MINING_POOLS_NOTE,
              emptyIsAnAnswer: true,
              enrich: withoutBasis,
              verify: (payload) => verifyMiningEcho(payload, { window }),
            },
          },
        ];
      }
      const limit = int("limit") ?? DEFAULT_POOL_BLOCK_ROWS;
      if (limit < 1 || limit > MAX_POOL_BLOCK_ROWS) {
        return `limit must be between 1 and ${MAX_POOL_BLOCK_ROWS}`;
      }
      return [
        {
          path: `${V1_MINING_POOLS_PATH}/${encodeURIComponent(id)}?window=${window}&limit=${limit}`,
          surface: "v1",
          aggregate: {
            note: MINING_POOLS_NOTE,
            emptyIsAnAnswer: true,
            enrich: withoutBasis,
            verify: (payload) => verifyMiningEcho(payload, { window, limit }, id),
          },
        },
      ];
    }
    case "nsm": {
      const asked = miningWindow(args, "nsm");
      if (typeof asked === "string") return asked;
      const { window } = asked;
      return [
        {
          path: `${V1_NSM_PATH}?window=${window}`,
          surface: "v1",
          aggregate: {
            note: NSM_NOTE,
            emptyIsAnAnswer: true,
            enrich: withoutBasis,
            verify: (payload) => verifyMiningEcho(payload, { window }),
          },
        },
      ];
    }
    case "block-arrival": {
      // The public `/v1/analytics/mining-pools/arrival`: its own three windows, every pool at once.
      if (args.raw.from !== undefined || args.raw.to !== undefined || args.flag("allTime")) {
        return "'block-arrival' takes lastDays 7, 30 or 90 (default 30), not from/to or allTime";
      }
      const days = args.raw.lastDays === undefined ? 30 : args.int("lastDays");
      if (days !== 7 && days !== 30 && days !== 90) {
        return "lastDays must be 7, 30 or 90 for 'block-arrival'";
      }
      const window = `${days}d`;
      return [
        {
          path: `${V1_BLOCK_ARRIVAL_PATH}?window=${window}`,
          surface: "v1",
          aggregate: {
            note: BLOCK_ARRIVAL_NOTE,
            emptyIsAnAnswer: true,
            enrich: compactBlockArrival,
            verify: (payload) => verifyMiningEcho(payload, { window }),
          },
        },
      ];
    }
    case "exchange-reserves": {
      // The public `/v1/labels/exchanges`. Ungrouped reads months and keeps the newest one beside
      // the window's change. Addresses only when asked for: every exchange's is ~60 rows, which a
      // plain "how much do exchanges hold" would carry for nothing.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      const exchange = str("exchange");
      if (exchange !== null && !isOneOf(EXCHANGES, exchange)) {
        return `exchange must be ${orList(EXCHANGES)}`;
      }
      const interval = groupBy === "day" ? "day" : "month";
      const query = new URLSearchParams();
      if (days.from !== null) query.set("from", days.from);
      if (days.to !== null) query.set("to", days.to);
      query.set("interval", interval);
      if (exchange !== null) query.set("exchange", exchange);
      const withAddresses = args.flag("withAddresses");
      if (withAddresses) query.set("addresses", "true");
      return [
        {
          path: `${V1_EXCHANGE_RESERVES_PATH}?${query.toString()}`,
          surface: "v1",
          ...(groupBy === "none" ? {} : { series: true as const }),
          aggregate: {
            note: EXCHANGE_RESERVES_NOTE,
            emptyIsAnAnswer: true,
            enrich: (payload: unknown) =>
              withAddressRows(groupBy === "none" ? withLastReservePoint(payload) : payload),
            verify: (payload) => verifyExchangeReservesEcho(payload, days, interval, exchange),
          },
        },
      ];
    }
    case "exchange-flows": {
      // The public `/v1/labels/exchanges/flows` and `/movements` in one call: the window's totals
      // (per period with groupBy) and its largest single movements beside them.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "none";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) return `groupBy must be ${orList(WINDOW_GROUP_BY)}`;
      const exchange = str("exchange");
      if (exchange !== null && !isOneOf(EXCHANGES, exchange)) {
        return `exchange must be ${orList(EXCHANGES)}`;
      }
      // A series for every exchange is many times the size a turn should carry.
      if (groupBy !== "none" && exchange === null) {
        return "groupBy day or month needs one exchange; without groupBy every exchange's totals come back in one call";
      }
      const interval = groupBy === "day" ? "day" : "month";
      const window = new URLSearchParams();
      if (days.from !== null) window.set("from", days.from);
      if (days.to !== null) window.set("to", days.to);
      if (exchange !== null) window.set("exchange", exchange);
      const flows = new URLSearchParams(window);
      flows.set("interval", interval);
      const movements = new URLSearchParams(window);
      movements.set("limit", "5");
      return [
        {
          path: `${V1_EXCHANGE_FLOWS_PATH}?${flows.toString()}`,
          surface: "v1",
          aggregate: {
            note: EXCHANGE_FLOWS_NOTE,
            emptyIsAnAnswer: true,
            ...(groupBy === "none" ? { enrich: withoutFlowPoints } : {}),
            verify: (payload) => verifyExchangeReservesEcho(payload, days, interval, exchange),
          },
        },
        {
          path: `${V1_EXCHANGE_MOVEMENTS_PATH}?${movements.toString()}`,
          surface: "v1",
          aggregate: {
            note: EXCHANGE_FLOWS_NOTE,
            emptyIsAnAnswer: true,
            verify: (payload) => verifyExchangeMovementsEcho(payload, days, exchange),
          },
        },
      ];
    }
    case "pool-balances": {
      // The public `/v1/analytics/pools`. A balance is a series by nature, so an ungrouped call reads
      // months; the window's closing balance alone is what mode 'window' already carries.
      const days = windowDays(args, nowMs);
      if (typeof days === "string") return days;
      const groupBy = str("groupBy") ?? "month";
      if (!isOneOf(WINDOW_GROUP_BY, groupBy)) {
        return `groupBy must be ${orList(WINDOW_GROUP_BY)} — for pool balances none lists months`;
      }
      const interval = groupBy === "day" ? "day" : "month";
      // One period earlier than asked, so the first asked period has a change to report too; the
      // extra point is marked as the baseline. The echo is checked against what was fetched.
      // Not for a daily window already at the API's 366-day limit: one more day would be refused.
      const span =
        days.from === null || days.to === null
          ? null
          : (Date.parse(`${days.to}T00:00:00Z`) - Date.parse(`${days.from}T00:00:00Z`)) /
            86_400_000;
      const roomForBaseline = interval === "month" || (span !== null && span < MAX_DAY_BUCKETS);
      const fetched = {
        from:
          days.from === null || !roomForBaseline
            ? days.from
            : priorPeriodStart(days.from, interval),
        to: days.to,
      };
      const query = new URLSearchParams();
      if (fetched.from !== null) query.set("from", fetched.from);
      if (fetched.to !== null) query.set("to", fetched.to);
      query.set("interval", interval);
      return [
        {
          path: `/v1/analytics/pools?${query.toString()}`,
          surface: "v1",
          aggregate: {
            note: POOL_BALANCES_NOTE,
            emptyIsAnAnswer: true,
            enrich: (payload) => withPoolBalanceChanges(payload, days.from, interval),
            verify: (payload) => verifySeriesEcho(payload, fetched, interval, null),
          },
        },
      ];
    }
  }
}

const hasDays = (args: ToolArgs) => args.raw.from !== undefined || args.raw.to !== undefined;

/**
 * The months a 'mining-pools' series is asked for, as `YYYY-MM` with `to` exclusive, or null for all
 * of them. Days inside a month are refused: the series holds whole months, and the days of the
 * payout addresses are 'miners'.
 */
function wholeMonths(
  args: ToolArgs,
  nowMs: number,
): { from: string | null; to: string | null } | string | null {
  if (!hasDays(args)) return null;
  const days = windowDays(args, nowMs);
  if (typeof days === "string") return days;
  if ([days.from, days.to].some((d) => d !== null && !d.endsWith("-01"))) {
    return `groupBy 'month' takes whole months: from and to must each be the 1st of a month, to EXCLUSIVE; for other days use 'miners', which groups by payout address and names no pool`;
  }
  return { from: days.from?.slice(0, 7) ?? null, to: days.to?.slice(0, 7) ?? null };
}

/**
 * The `/miners` window a 'mining-pools' or 'nsm' call asks for, as the page's own key: `lastDays`
 * of 7, 30, 90 or 365 (30 by default), or `allTime` for all of history. Anything else is an error
 * naming the mode that answers it.
 */
function miningWindow(args: ToolArgs, mode: "mining-pools" | "nsm"): { window: string } | string {
  if (hasDays(args)) {
    const windows = `takes lastDays (${orList(MINING_WINDOW_DAYS.map(String))}) or allTime, not from/to`;
    return mode === "nsm"
      ? `'nsm' ${windows}`
      : `'mining-pools' ${windows}; for calendar months pass the same from/to with groupBy 'month', which gives each NAMED pool's blocks and share in those months, back to October 2016`;
  }
  if (args.flag("allTime")) {
    if (args.raw.lastDays !== undefined) return "pass lastDays or allTime, not both";
    return { window: "all" };
  }
  if (args.raw.lastDays === undefined) return { window: "30d" };
  const days = args.int("lastDays");
  if (days === null || !(MINING_WINDOW_DAYS as readonly number[]).includes(days)) {
    return `lastDays must be ${orList(MINING_WINDOW_DAYS.map(String))} here, or pass allTime for all of history`;
  }
  return { window: days === 365 ? "1y" : `${days}d` };
}
