import { Hono, type Context } from "hono";
import { createWindowAdmission, windowBusyResponse, type WindowAdmission } from "./admission";
import type { ChainWindowGroupBy, CrossChainGroupBy } from "@/domain";
import { bucketStarts } from "./buckets";
import type { DailyView, AnalyticsData } from "./data";
import type {
  AnalyticsInterval,
  ActivityData,
  ActivityQuery,
  CrossChainData,
  CrossChainQuery,
  MigrationsData,
  MigrationsQuery,
  AnalyticsEnvelope,
  ShieldingFlowData,
  ShieldingFlowQuery,
  TransactionFlowData,
  TransactionFlowQuery,
} from "./dto";
import {
  activityBucket,
  coverage,
  crossSide,
  crossToken,
  publicTokenKey,
  flowBucket,
  iso,
  migrationCell,
  sumFlowRows,
} from "./map";
import {
  CROSSCHAIN_PROTOCOLS,
  MIGRATION_SOURCES,
  ANALYTICS_POOLS,
  unmeasuredPoolCounts,
  zeroPoolCounts,
  parseAmount,
  parseChains,
  parseGroupBy,
  parseInterval,
  parseOneOf,
  parsePools,
  parseWindow,
  zecTextToZat,
  type ParsedWindow,
} from "./params";
import { TRANSACTION_FLOW_BASIS, buildTransactionFlow } from "./transaction-flow";
import { SHAPE_PARAMS, applyShape, parseShape } from "../series-shape";
import { createKeyedCache } from "../keyed-cache";
import { errorBody, paramErrorResponse, setCache } from "../http";
import type { V1Error } from "../dto";
import { MAX_DAY_BUCKETS, ParamError, rejectUnknown } from "../params";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { MAINNET_SITE_URL as SITE } from "@/lib/network";

/**
 * The windowed analytics on the public `/v1`: activity, shielding flow, pool migrations and the
 * cross-chain aggregate over any window. Two properties set them apart from the private routes:
 *
 *  - Strict parameters: the private routes coerce bad input to "all" for their one lockstep
 *    caller; a stranger's client cannot see that, so every malformed value here is a 400 that
 *    names it (`./params.ts`).
 *  - Coverage in the payload: each response says whether it is complete, partial or a lower bound,
 *    and why (`map.coverage`).
 *
 * Every figure comes from a query this service already runs; see `./data.ts`. The shapes are
 * `./dto.ts`.
 */

/** Closed windows (ending before yesterday) cannot change; everything else is cached briefly. */
const CLOSED_TTL_MS = 6 * 60 * 60 * 1000;
const OPEN_TTL_MS = 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
/** What the held answers may total, as JSON. */
const CACHE_MAX_BYTES = 32 * 1024 * 1024;

export interface WindowedAnalyticsDeps {
  data: AnalyticsData;
  now?: () => number;
  log?: (m: string) => void;
  /** Shared with the other window reads on the same pool, so the bound covers them together. */
  admission?: WindowAdmission;
}

/** The four endpoints, by the name the cache keys them on. */
type AnalyticsEndpoint = "activity" | "shielding-flow" | "migrations" | "crosschain";

/**
 * The four endpoints. The cross-chain aggregate is `/v1/crosschain/aggregate`, because
 * `/v1/crosschain/*` already names transfers and per-chain flows and a bare `crosschain` would read
 * as the subtree.
 */
export const WINDOWED_ANALYTICS_PATHS = {
  activity: "/v1/analytics/activity",
  "shielding-flow": "/v1/analytics/shielding-flow",
  migrations: "/v1/analytics/migrations",
  crosschain: "/v1/crosschain/aggregate",
} as const satisfies Record<AnalyticsEndpoint, string>;

/**
 * The windowed analytics, mounted inside `v1Routes` so `/v1`'s own middleware (CORS, ETag, request
 * id, read-only methods) and its 404 apply unchanged; this sub-app adds the routes, a public cache
 * header and the strict-parameter error mapping.
 */
export function windowedAnalyticsRoutes(deps: WindowedAnalyticsDeps): Hono {
  const { data } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const nowSeconds = () => Math.floor(now() / 1000);
  const errorBodyNow = (c: Context, code: V1Error["error"]["code"], message: string) =>
    errorBody(c, code, message, nowSeconds());

  const admit = deps.admission ?? createWindowAdmission();
  // A value floor reads every crossing in the window, several times an ordinary window's cost, and
  // any amount is a new question. One at a time, so floors can never hold every shared turn.
  const floorTurn = createWindowAdmission(1);
  const admitFloor: WindowAdmission = (work) => floorTurn(() => admit(work));

  const onError = (err: Error, c: Context) => {
    const invalid = paramErrorResponse(err, c, nowSeconds());
    if (invalid) return invalid;
    const busy = windowBusyResponse(err, c, nowSeconds());
    if (busy) return busy;
    log(`analytics api: ${c.req.path} failed — ${String(err)}`);
    return c.json(
      errorBodyNow(
        c,
        "upstream_unavailable",
        "the chain index could not answer just now; retry shortly",
      ),
      503,
    );
  };

  /**
   * Keyed on the endpoint and the normalised query, never on the caller: the answer does not depend
   * on who asked. Concurrent askers of one window share its run (one query, one turn at the gate);
   * closed windows are kept for hours, anything touching today for a minute. An answer may refuse
   * the hours itself (`whole`), when a day it covers has not been counted yet.
   */
  const keyed = createKeyedCache({ now, max: CACHE_MAX_ENTRIES, maxBytes: CACHE_MAX_BYTES });
  const cached = <T>(
    key: string,
    toTimestamp: number,
    load: () => Promise<T>,
    turn: WindowAdmission = admit,
    whole: (body: T) => boolean = () => true,
  ): Promise<T> =>
    keyed(
      key,
      (body: T) => {
        const todayStart = Math.floor(nowSeconds() / DAY_SECONDS) * DAY_SECONDS;
        return toTimestamp <= todayStart - DAY_SECONDS && whole(body) ? CLOSED_TTL_MS : OPEN_TTL_MS;
      },
      () => turn(load),
    );

  /** The envelope's chain-facing parts, read once per response. `view`, or its newest day. */
  async function frame(
    w: ParsedWindow,
    view: DailyView | number | null,
    floorNotes: readonly string[],
  ) {
    const [tip, heights, dailyThrough] = await Promise.all([
      data.tip(),
      data.heights(w.fromTimestamp, w.toTimestamp),
      typeof view === "string" ? data.dailyThrough(view) : view,
    ]);
    return {
      window: {
        from: w.from,
        to: w.to,
        toExclusive: true as const,
        fromTimestamp: w.fromTimestamp,
        toTimestamp: w.toTimestamp,
        fromHeight: heights.lo,
        toHeight: heights.hi,
      },
      indexed: { height: tip.height, timestamp: tip.timestamp, time: iso(tip.timestamp) },
      coverage: coverage({
        toTimestamp: w.toTimestamp,
        nowSeconds: nowSeconds(),
        dailyThrough,
        floorNotes,
      }),
      asOf: nowSeconds(),
    };
  }

  function currencyParam(raw: string | undefined): string {
    const currency = (raw ?? "usd").trim().toLowerCase();
    const offered = data.currencies();
    if (offered.includes(currency)) return currency;
    if (offered.length <= 1 && /^[a-z]{3}$/.test(currency)) {
      throw new ParamError(
        "invalid_parameter",
        `currency rates are still loading; only usd is available right now`,
      );
    }
    throw new ParamError("invalid_parameter", `currency must be one of ${offered.join(", ")}`);
  }

  // Ranking and field selection are applied to the cached answer, never part of what is cached:
  // a ranked view of a window must not re-run the window's query.
  const cacheKey = (endpoint: AnalyticsEndpoint, c: Context) => {
    const q = c.req.query();
    const sorted = Object.keys(q)
      .filter((k) => !(SHAPE_PARAMS as readonly string[]).includes(k))
      .sort()
      .map((k) => `${k}=${q[k]}`)
      .join("&");
    return `${endpoint}?${sorted}`;
  };

  // --------------------------------------------------------------------------- /activity
  const activity = async (c: Context) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval", "minZec", "minFiat", "currency", ...SHAPE_PARAMS]);
    const shape = parseShape(q);
    const w = parseWindow(q);
    const interval = parseInterval(q.interval, w);
    const minZec = parseAmount("minZec", q.minZec);
    const minFiat = parseAmount("minFiat", q.minFiat);
    const currency = currencyParam(q.currency);
    const query: ActivityQuery = {
      from: w.from,
      to: w.to,
      interval,
      minZec: minZec?.text ?? null,
      minFiat: minFiat?.text ?? null,
      currency,
    };

    const body = await cached(
      cacheKey("activity", c),
      w.toTimestamp,
      async () => {
        const groupBy = interval as ChainWindowGroupBy;
        const [win, perBucket, poolDaysThrough] = await Promise.all([
          data.window(
            {
              fromTimestamp: w.fromTimestamp,
              toTimestamp: w.toTimestamp,
              ...(minZec === null ? {} : { minCrossingZat: zecTextToZat(minZec.text) }),
              ...(minFiat === null
                ? {}
                : { minCrossingValue: minFiat.value, crossingCurrency: currency }),
            },
            groupBy,
            currency,
          ),
          interval === "none"
            ? Promise.resolve(new Map())
            : data.poolTxByBucket(w.fromTimestamp, w.toTimestamp, groupBy),
          interval === "none" ? Promise.resolve(null) : data.dailyThrough("chain_day_pool_tx"),
        ]);

        const unknowns: AnalyticsEnvelope<ActivityQuery, ActivityData>["unknowns"] = {};
        const pc = win.poolTxCounts;
        // `transparentOnly` exists only on the exact block-range count. Above that range the
        // per-pool figures come from day totals, which hold one row per pool, so a transaction
        // using no pool has nowhere to be counted — unmeasured, never zero.
        // A window holding no block at all is a measured zero.
        const transparentOnly =
          pc !== null ? pc.transparentOnly : win.poolTxCountsUnavailable === "no-blocks" ? 0 : null;
        if (transparentOnly === null)
          unknowns["data.totals.transactions.byPool.transparentOnly"] = "unmeasured";
        // Day totals missing for the whole window are our gap, not a chain where no transaction
        // used a pool, so each count is unmeasured rather than zero.
        const totalsByPool = unmeasuredPoolCounts();
        for (const pool of ANALYTICS_POOLS) {
          totalsByPool[pool] =
            pc !== null ? pc[pool] : win.poolTxCountsUnavailable === "no-blocks" ? 0 : null;
          if (totalsByPool[pool] === null)
            unknowns[`data.totals.transactions.byPool.${pool}`] = "unmeasured";
        }
        const totals = activityBucket(win.totals, { ...totalsByPool, transparentOnly }, null);
        // The day totals hold a row only where a pool was used, so within the days they cover a
        // missing pool is a measured zero. A bucket starting after the last day they cover has not
        // been counted yet: the same gap, bucket by bucket.
        const buckets = win.groups.map((g, i) => {
          if (poolDaysThrough !== null && g.timestamp <= poolDaysThrough) {
            const byPool = perBucket.get(g.timestamp) ?? zeroPoolCounts();
            return activityBucket(g, byPool, utcDayFromSeconds(g.timestamp));
          }
          for (const pool of ANALYTICS_POOLS)
            unknowns[`data.buckets.${i}.transactions.byPool.${pool}`] = "unmeasured";
          return activityBucket(g, unmeasuredPoolCounts(), utcDayFromSeconds(g.timestamp));
        });

        const floorNotes: string[] = [];
        if (win.totals.blocksCovered < win.totals.blocks) {
          floorNotes.push(
            `Fees are a lower bound: ${win.totals.blocksCovered} of ${win.totals.blocks} blocks have a derivable fee total.`,
          );
        }
        const t = win.totals;
        if (
          t.pricedCrossings !== undefined &&
          t.consideredCrossings !== undefined &&
          t.pricedCrossings < t.consideredCrossings
        ) {
          floorNotes.push(
            `overFloor counts are a lower bound: ${t.pricedCrossings} of ${t.consideredCrossings} crossings fell on a day with a known price.`,
          );
        }
        return {
          query,
          ...(await frame(w, "chain_day_rollup", floorNotes)),
          source: { name: "ShieldedScan" as const, url: `${SITE}/analytics` },
          data: { interval, totals, buckets },
          unknowns,
        } satisfies AnalyticsEnvelope<ActivityQuery, ActivityData>;
      },
      minZec === null && minFiat === null ? admit : admitFloor,
    );
    return c.json(applyShape(body, shape));
  };

  // ---------------------------------------------------------------------- /shielding-flow
  const transactionFlow = (c: Context, w: ParsedWindow, interval: AnalyticsInterval) =>
    cached(
      cacheKey("shielding-flow", c),
      w.toTimestamp,
      async () => {
        // The day table whatever the interval: a window may start mid-month.
        const [flows, lastDay] = await Promise.all([
          data.transactionFlows(w.fromTimestamp, w.toTimestamp, interval),
          data.dailyThrough("chain_day_shielding_flow"),
        ]);
        const built = buildTransactionFlow(flows, w, interval, lastDay);
        return {
          query: { from: w.from, to: w.to, interval, basis: "transaction" as const },
          ...(await frame(w, lastDay, built.floorNotes)),
          source: { name: "ShieldedScan" as const, url: `${SITE}/charts/shielding-flow` },
          basis: TRANSACTION_FLOW_BASIS,
          data: built.data,
          unknowns: built.unknowns,
        } satisfies AnalyticsEnvelope<TransactionFlowQuery, TransactionFlowData>;
      },
      admit,
      (body) => body.coverage.status === "complete",
    );

  const shieldingFlow = async (c: Context) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval", "pool", "basis", ...SHAPE_PARAMS]);
    const shape = parseShape(q);
    const w = parseWindow(q);
    const interval = parseInterval(q.interval, w);
    if (parseOneOf("basis", q.basis, ["pool", "transaction"] as const) === "transaction") {
      if (q.pool) {
        throw new ParamError(
          "invalid_parameter",
          "pool cannot be combined with basis=transaction, which nets each transaction across all pools",
        );
      }
      return c.json(applyShape(await transactionFlow(c, w, interval), shape));
    }
    const pools = parsePools(q.pool);
    const query: ShieldingFlowQuery = { from: w.from, to: w.to, interval, pool: pools };

    const body = await cached(cacheKey("shielding-flow", c), w.toTimestamp, async () => {
      const rows = await data.flows(w.fromTimestamp, w.toTimestamp, interval as ChainWindowGroupBy);
      const byBucket = new Map<number, typeof rows>();
      for (const r of rows) byBucket.set(r.bucketTs, [...(byBucket.get(r.bucketTs) ?? []), r]);
      // Every period in the window gets a bucket: a period with no rows moved nothing, which is
      // a measured zero rather than a gap.
      const buckets = bucketStarts(w, interval).map((ts) =>
        flowBucket(byBucket.get(ts) ?? [], pools, utcDayFromSeconds(ts)),
      );
      return {
        query,
        ...(await frame(w, "chain_day_pool_boundary", [])),
        source: { name: "ShieldedScan" as const, url: `${SITE}/shielded` },
        data: { interval, totals: flowBucket(sumFlowRows(rows), pools, null), buckets },
        unknowns: {},
      } satisfies AnalyticsEnvelope<ShieldingFlowQuery, ShieldingFlowData>;
    });
    return c.json(applyShape(body, shape));
  };

  // -------------------------------------------------------------------------- /migrations
  const migrations = async (c: Context) => {
    const q = c.req.query();
    rejectUnknown(q, ["from", "to", "interval", "source", "destination", "currency"]);
    const w = parseWindow(q);
    const interval = parseInterval(q.interval, w);
    const source = parseOneOf("source", q.source, MIGRATION_SOURCES);
    const destination = parseOneOf("destination", q.destination, ANALYTICS_POOLS);
    const currency = currencyParam(q.currency);
    if (interval !== "none" && source === null && destination === null) {
      throw new ParamError(
        "invalid_parameter",
        "interval=day or month needs source or destination, which keeps a per-period matrix small; use interval=none for the full matrix",
      );
    }
    const query: MigrationsQuery = {
      from: w.from,
      to: w.to,
      interval,
      source,
      destination,
      currency,
    };

    const body = await cached(cacheKey("migrations", c), w.toTimestamp, async () => {
      const [totalRows, bucketRows] = await Promise.all([
        data.migrations(w.fromTimestamp, w.toTimestamp, "none", currency, source, destination),
        interval === "none"
          ? Promise.resolve([])
          : data.migrations(
              w.fromTimestamp,
              w.toTimestamp,
              interval as ChainWindowGroupBy,
              currency,
              source,
              destination,
            ),
      ]);
      const byBucket = new Map<number, typeof bucketRows>();
      for (const r of bucketRows) {
        const ts = r.bucketTs ?? 0;
        byBucket.set(ts, [...(byBucket.get(ts) ?? []), r]);
      }
      const unpriced = totalRows.reduce((s, r) => s + (r.txCount - r.pricedTxCount), 0);
      const floorNotes =
        unpriced > 0
          ? [
              `${unpriced} migrations fell on a day with no known ${currency} close, so their value is not included.`,
            ]
          : [];
      return {
        query,
        ...(await frame(w, "chain_day_pool_migration", floorNotes)),
        source: { name: "ShieldedScan" as const, url: `${SITE}/charts/pool-migrations` },
        data: {
          interval,
          totals: totalRows.map((r) => migrationCell(r, currency)),
          // Every period in the window, so an empty `cells` list is a measured "none that
          // period" rather than a period that silently went missing.
          buckets: bucketStarts(w, interval).map((ts) => ({
            periodStart: utcDayFromSeconds(ts),
            cells: (byBucket.get(ts) ?? []).map((r) => migrationCell(r, currency)),
          })),
        },
        unknowns: {},
      } satisfies AnalyticsEnvelope<MigrationsQuery, MigrationsData>;
    });
    return c.json(body);
  };

  // -------------------------------------------------------------------------- /crosschain
  const crosschain = async (c: Context) => {
    const q = c.req.query();
    rejectUnknown(q, [
      "from",
      "to",
      "groupBy",
      "direction",
      "chain",
      "protocol",
      "minZec",
      "minUsd",
      ...SHAPE_PARAMS,
    ]);
    const shape = parseShape(q);
    const w = parseWindow(q);
    const groupBy = parseGroupBy(q.groupBy);
    if (groupBy === "day" && (w.toTimestamp - w.fromTimestamp) / DAY_SECONDS > MAX_DAY_BUCKETS) {
      throw new ParamError(
        "invalid_parameter",
        `groupBy=day covers at most ${MAX_DAY_BUCKETS} days per request`,
      );
    }
    const direction = parseOneOf("direction", q.direction, ["in", "out"] as const);
    const protocol = parseOneOf("protocol", q.protocol, CROSSCHAIN_PROTOCOLS);
    const chain = parseChains(q.chain);
    const minZec = parseAmount("minZec", q.minZec);
    const minUsd = parseAmount("minUsd", q.minUsd);
    const query: CrossChainQuery = {
      from: w.from,
      to: w.to,
      groupBy,
      direction,
      chain,
      protocol,
      minZec: minZec?.text ?? null,
      minUsd: minUsd?.text ?? null,
    };

    const body = await cached(cacheKey("crosschain", c), w.toTimestamp, async () => {
      const agg = await data.crosschain(
        {
          fromTimestamp: w.fromTimestamp,
          toTimestamp: w.toTimestamp,
          ...(direction === null ? {} : { direction }),
          ...(protocol === null ? {} : { protocol }),
          ...(chain.length === 0 ? {} : { counterpartChains: chain }),
          ...(minZec === null ? {} : { minZecZat: zecTextToZat(minZec.text) }),
          ...(minUsd === null ? {} : { minUsdAtSwap: minUsd.value }),
        },
        (groupBy === "protocol" ? "venue" : groupBy) as CrossChainGroupBy,
      );
      const floorNotes = [
        "Public swap protocols only (NEAR Intents, Maya, THORChain), completed transfers only. Exchange withdrawals and aggregators are not included, so every total is a lower bound.",
      ];
      if (minUsd !== null) {
        floorNotes.push(
          "A transfer with no published dollar value is excluded by minUsd rather than assumed to clear it.",
        );
      }
      if (groupBy === "token") {
        floorNotes.push(
          "A null asset is either a token the protocol named only by its contract address (kind unidentified) or a chain's own coin with no known ticker (kind native).",
        );
      }
      // The store spells "no transfer matched" as 0 on both bounds.
      const counted = agg.firstAt > 0;
      const groups = agg.groups.map((g) => {
        const token = g.token === undefined ? undefined : crossToken(g.token);
        return {
          key: token === undefined ? g.key : publicTokenKey(token),
          ...(token === undefined ? {} : { token }),
          in: crossSide(g.in),
          out: crossSide(g.out),
        };
      });
      return {
        query,
        ...(await frame(w, null, floorNotes)),
        source: {
          name: "ShieldedScan" as const,
          url: `${SITE}/cross-chain/${groupBy === "token" ? "tokens" : "flows"}`,
        },
        data: {
          groupBy,
          totals: { in: crossSide(agg.totals.in), out: crossSide(agg.totals.out) },
          groups,
          firstAt: counted ? agg.firstAt : null,
          lastAt: counted ? agg.lastAt : null,
        },
        unknowns: {
          ...(counted
            ? {}
            : { "data.firstAt": "nonexistent" as const, "data.lastAt": "nonexistent" as const }),
          // A token named only by contract is unknown to us, never encrypted.
          ...Object.fromEntries(
            groups.flatMap((g, i) =>
              g.token?.asset === null
                ? [[`data.groups.${i}.token.asset`, "unmeasured" as const]]
                : [],
            ),
          ),
        },
      } satisfies AnalyticsEnvelope<CrossChainQuery, CrossChainData>;
    });
    return c.json(applyShape(body, shape));
  };

  // A minute at the browser and a shared cache alike: closed windows are cached for hours in
  // process, so a short public lifetime costs nothing and keeps a window touching today honest.
  const publicCache = async (c: Context, next: () => Promise<void>) => {
    await next();
    if (c.res.status === 200) setCache(c, "windowedAnalytics");
  };
  const app = new Hono();
  app.onError(onError);
  for (const path of Object.values(WINDOWED_ANALYTICS_PATHS)) app.use(path, publicCache);
  app.get(WINDOWED_ANALYTICS_PATHS.activity, activity);
  app.get(WINDOWED_ANALYTICS_PATHS["shielding-flow"], shieldingFlow);
  app.get(WINDOWED_ANALYTICS_PATHS.migrations, migrations);
  app.get(WINDOWED_ANALYTICS_PATHS.crosschain, crosschain);
  return app;
}
