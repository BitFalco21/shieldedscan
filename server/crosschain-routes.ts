import { Hono } from "hono";
import {
  DAY_SECONDS,
  DESTINATION_WINDOW_DAYS,
  parseChainFilter,
  parseCrossChainGroupBy,
  parseDirectionFilter,
  parseMinUsdFilter,
  parseMinZecFilter,
  parseProtocolFilter,
  parseUtcDayStart,
  parseWindowDays,
  type CrossChainAggregate,
  type CrossChainFlowSummary,
  type DestinationWindows,
  type ListedChain,
} from "@/domain";
import { Cached } from "./cached";
import { coalesced } from "./coalesce";
import type { CrossChainStorePort, CrossChainVolume } from "./crosschain-store";
import { clampPageSize } from "./page-size";

/** ZEC arriving per source chain per month: the chart library's inflow-by-chain series. */
export const INFLOW_BY_CHAIN_PATH = "/crosschain/inflow-by-chain";
/** ZEC leaving per destination chain per month. */
export const OUTFLOW_BY_CHAIN_PATH = "/crosschain/outflow-by-chain";
/** ZEC per swap venue per month, both directions. */
export const VENUE_MONTHS_PATH = "/crosschain/venue-months";
/** Inbound ZEC per Zcash address kind per month. */
export const INFLOW_KINDS_PATH = "/crosschain/inflow-kinds";
/** Every counterpart chain the transfer list shows, per direction: the list's column menus. */
export const LISTED_CHAINS_PATH = "/crosschain/chains";
/** Inbound swaps per source chain and Zcash address family, over each chart range. */
export const DESTINATION_WINDOWS_PATH = "/crosschain/destination-windows";

/**
 * How long a shared aggregate is held. New transfers arrive from venue polls a minute apart, so
 * a reader sees a figure at most this many seconds older than the table, never a different kind
 * of figure: the transfer count stays an exact count, of the table as it was then.
 */
const COUNT_TTL_MS = 20_000;
const AGGREGATE_TTL_MS = 30_000;
const CHAINS_TTL_MS = 60_000;
/**
 * Distinct narrowings held at once. The narrowing space is open (chain lists, thresholds), so the
 * cap is what keeps a caller varying the query from growing memory; the common views are read
 * often enough to stay held.
 */
const MAX_COUNT_KEYS = 500;
const MAX_AGGREGATE_KEYS = 200;
const MAX_FLOW_WINDOWS = 50;

/**
 * Every narrowing this surface accepts, parsed through the domain so an unrecognised value means
 * "all" rather than reaching SQL. One function, so the list, its count and the aggregate read the
 * query the same way.
 */
export function narrowingFromQuery(q: Record<string, string>) {
  const minUsdAtSwap = parseMinUsdFilter(q.min);
  const minZecZat = parseMinZecFilter(q.minZec);
  return {
    protocol: parseProtocolFilter(q.protocol || undefined),
    direction: parseDirectionFilter(q.direction || undefined),
    sourceChains: parseChainFilter(q.source),
    destinationChains: parseChainFilter(q.destination),
    // Direction-blind, and not expressible with the two above: they AND together, so naming one
    // chain on both would be the empty set rather than "that chain at either end".
    counterpartChains: parseChainFilter(q.chain),
    // Omitted rather than null, so `minUsdAtSwap !== undefined` is the single test for "a
    // threshold was asked for".
    ...(minUsdAtSwap === null ? {} : { minUsdAtSwap }),
    ...(minZecZat === null ? {} : { minZecZat }),
  };
}

/**
 * A cache key for a parsed narrowing: every field the object carries, in sorted order, so two
 * queries share an answer only when everything that reaches SQL is the same. Built from the parsed
 * object rather than the raw query string, so spelling, order and unknown parameters cannot split
 * or merge entries, and a field added to the parser is in the key without anyone remembering to
 * add it. Chain lists arrive sorted and deduplicated from `parseChainFilter`.
 */
export function narrowingKey(narrowing: object): string {
  const entries = Object.entries(narrowing)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(entries);
}

/**
 * Inbound swaps per (source chain, address family) over each trailing window the chart offers,
 * anchored on `nowSec`: the same grouped rows `/v1/crosschain/destinations` reads, one read each.
 */
export async function destinationWindows(
  store: CrossChainStorePort,
  nowSec: number,
): Promise<DestinationWindows> {
  const windows = await Promise.all(
    DESTINATION_WINDOW_DAYS.map(async (days) => {
      const fromTimestamp = days === null ? null : nowSec - days * DAY_SECONDS;
      const rows = await store.crossChainEdges(fromTimestamp);
      return {
        days,
        fromTimestamp,
        buckets: rows
          .filter((r) => r.direction === "in")
          .map((r) => ({
            chain: r.chain,
            kind: r.addressKind,
            transfers: r.transfers,
            zat: r.zecAmountZat,
          })),
      };
    }),
  );
  return { asOf: nowSec, windows };
}
/**
 * The private cross-chain surface: the transfer list, the aggregates and the lookups the frontend
 * and the agent read.
 *
 * A separate module so tests (including the agent's) can mount the real routes and check their
 * echoes of the applied narrowing, rather than serving canned payloads.
 *
 * Mounted only on mainnet: cross-chain is a mainnet-only dataset (no venue bridges testnet ZEC).
 */

/**
 * A ceiling, not an expectation: venues batch, so one Zcash transaction can settle many crossings;
 * 25 covers the widest observed while keeping the per-view read small. The exact `total` travels
 * beside the rows, so a capped answer says how much it left out.
 */
const MAX_LEGS_PER_TX = 25;

export function crosschainRoutes(store: CrossChainStorePort): Hono {
  const app = new Hono();

  /*
   * The full-table reads behind every view of the cross-chain pages, shared by whoever asks within
   * a few seconds of each other: concurrent identical requests run one query, and a crowd costs
   * Postgres one aggregate per key per TTL rather than one per view. The keyset list is not
   * shared: it is an index seek, and its cursors make most pages unique.
   */
  const countCache = coalesced<number>(COUNT_TTL_MS, MAX_COUNT_KEYS);
  const flowsCache = coalesced<CrossChainFlowSummary>(AGGREGATE_TTL_MS, MAX_FLOW_WINDOWS);
  const aggregateCache = coalesced<CrossChainAggregate>(AGGREGATE_TTL_MS, MAX_AGGREGATE_KEYS);
  const volumeCache = new Cached<CrossChainVolume>(AGGREGATE_TTL_MS);
  const chainsCache = new Cached<ListedChain[]>(CHAINS_TTL_MS);

  app.get("/crosschain/transfers", async (c) => {
    const { before, after, limit } = c.req.query();
    const parsed = Number(limit);
    const filters = narrowingFromQuery(c.req.query());
    const page = await store.list(
      {
        before: before || undefined,
        after: after || undefined,
        limit: clampPageSize(parsed, 25),
      },
      filters,
    );
    return c.json({
      ...page,
      /*
       * What was actually applied, echoed back. A filter dropped somewhere between the UI and SQL
       * still returns a well-formed (unfiltered) list, so the adapter compares this echo with what
       * it asked for and refuses a mismatch.
       */
      applied: {
        sourceChains: filters.sourceChains,
        destinationChains: filters.destinationChains,
        // `null` rather than omitted: an absent key means "an API too old to know this filter",
        // which the adapter must refuse, while an explicit null means "asked for nothing".
        minUsdAtSwap: filters.minUsdAtSwap ?? null,
        minZecZat: filters.minZecZat ?? null,
      },
    });
  });

  // Still an exact count, of the table as it stood up to COUNT_TTL_MS ago.
  app.get("/crosschain/transfers-count", async (c) => {
    const narrowing = narrowingFromQuery(c.req.query());
    const total = await countCache(narrowingKey(narrowing), () => store.countFiltered(narrowing));
    return c.json({ total });
  });

  app.get("/crosschain/flows", async (c) => {
    const windowDays = parseWindowDays(c.req.query("days"));
    // `windowDays` comes back from the store, so it echoes what was applied rather than what was
    // asked.
    return c.json(await flowsCache(String(windowDays), () => store.flows(windowDays)));
  });

  /**
   * A narrowed slice of the crossings, totalled and grouped along one axis.
   *
   * `from`/`to` are UTC calendar days and the window is half-open (`from` inclusive, `to`
   * exclusive), so `from=2026-07-01&to=2026-08-01` is exactly July. An unparseable day is dropped
   * rather than rejected, like every filter here; the caller learns what survived from the echo,
   * which it must check.
   */
  app.get("/crosschain/aggregate", async (c) => {
    const q = c.req.query();
    const fromTimestamp = parseUtcDayStart(q.from);
    const toTimestamp = parseUtcDayStart(q.to);
    const filters = {
      ...narrowingFromQuery(q),
      ...(fromTimestamp === null ? {} : { fromTimestamp }),
      ...(toTimestamp === null ? {} : { toTimestamp }),
    };
    const groupBy = parseCrossChainGroupBy(q.groupBy);
    // `applied` comes back inside the aggregate, from the store, so it echoes what was applied. An
    // older API would ignore an unknown `?from=` and answer all-time, so a caller that asked for a
    // window and does not see it echoed must refuse the payload.
    const key = narrowingKey({ ...filters, groupBy });
    return c.json(await aggregateCache(key, () => store.aggregate(filters, groupBy)));
  });

  app.get(LISTED_CHAINS_PATH, async (c) =>
    c.json(await chainsCache.get(() => store.listedChains())),
  );
  app.get("/crosschain/volume", async (c) => c.json(await volumeCache.get(() => store.volume())));
  app.get("/crosschain/volume-series", async (c) => c.json(await store.volumeSeries()));
  app.get(INFLOW_BY_CHAIN_PATH, async (c) => c.json(await store.inflowByChain()));
  app.get(OUTFLOW_BY_CHAIN_PATH, async (c) => c.json(await store.outflowByChain()));
  app.get(VENUE_MONTHS_PATH, async (c) => c.json(await store.volumeByVenue()));
  app.get(INFLOW_KINDS_PATH, async (c) => c.json(await store.inflowByAddressKind()));
  // Six grouped reads, at most once per ten minutes however many pages ask.
  const windowsMemo = new Cached<DestinationWindows>(600_000);
  app.get(DESTINATION_WINDOWS_PATH, async (c) =>
    c.json(await windowsMemo.get(() => destinationWindows(store, Math.floor(Date.now() / 1000)))),
  );

  // The crossings a Zcash transaction is a leg of, for the `/tx` page's swap strip. Always 200 with
  // a list and its exact total (empty is the common answer), with the txid echoed so an adapter can
  // refuse an answer about another transaction. Malformed input is a 400, never an empty list.
  app.get("/crosschain/transfers/by-zcash-tx/:txid", async (c) => {
    const txid = c.req.param("txid").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(txid)) {
      return c.json({ error: "txid must be 64 hex characters" }, 400);
    }
    const { transfers, total } = await store.byZcashTxid(txid, MAX_LEGS_PER_TX);
    return c.json({ zcashTxid: txid, total, transfers });
  });

  app.get("/crosschain/transfers/:id", async (c) => {
    const transfer = await store.get(c.req.param("id"));
    // 404 means "no such transfer" and nothing else; a failure to reach a venue never surfaces as
    // 404.
    if (!transfer) return c.json({ error: "not found" }, 404);
    return c.json(transfer);
  });

  return app;
}
