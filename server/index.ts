import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import type { Context, Next } from "hono";
import { analyticsRoutes } from "./analytics-routes";
import { chartSeriesRoutes } from "./chart-series-routes";
import { claimPrimary } from "./api-role";
import { bearerAuth } from "./auth";
import { crosschainRoutes } from "./crosschain-routes";
import { defillamaRoutes } from "./defillama-routes";
import { log } from "./entrypoint";
import { RemoteLiveState, primaryProxyRoutes } from "./live-state";
import { MarketCapTracker } from "./market-caps";
import { MARKET_ASSETS_PATH, marketRoutes } from "./market-routes";
import { mcpRoutes } from "./mcp";
import { createNetmapReader } from "./netmap/snapshot";
import { createPool } from "./pg-pool";
import { isPublicPath } from "./public-paths";
import { RateLimiter } from "./rate-limit";
import { venueSlot } from "./venue-slot";
import { reorgRoutes } from "./reorg-routes";
import { createDrain } from "./shutdown";
import { socialRoutes } from "./social-routes";
import { V1_VERSION } from "./v1/descriptor";
import { backfillUntilComplete } from "./venue-backfill";
import { ALL_PROTOCOLS, type IngestDeps, startPolling } from "./venue-poll";
import { INTENTS_MIN_INTERVAL_MS } from "./venues";
import { ZipIndexTracker } from "./zips";
import { ZIP_INDEX_PATH, zipsRoutes } from "./zips-routes";
import { ZNS_MAINNET_URL, ZNS_MAINNET_VIEWING_KEY, ZnsTracker } from "./zns";
import type { ZnsNameSource } from "./zns-names";
import { RemoteZnsNames, znsNamesRoutes } from "./zns-names-link";
import { znsRoutes } from "./zns-routes";
import { mountAgent } from "./app/agent";
import {
  AGENT_ENABLED,
  DATABASE_URL,
  EXTERNAL_SOURCES,
  INTENTS_JWT,
  IS_PRIMARY,
  IS_TESTNET,
  MIDGARD_VENUES,
  NETWORK,
  NODE_RPC_URL,
  PORT,
  PUBLIC_API_ENABLED,
  ROLE,
  TOKEN,
  USE_POSTGRES,
  ZERO_INDEXER_HUB_URL,
} from "./app/config";
import { startChainTrackers, startMempoolRecorder } from "./app/jobs";
import { createLiveSources } from "./app/live";
import { mountIndexOnlyRoutes, mountNodeRoutes, notConfigured } from "./app/node-routes";
import { IndexChainSource } from "./index-chain-source";
import { createChainIndexStores, createCrossChainStore } from "./app/stores";
import { createV1App } from "./app/v1";
import { type HubQueueReader, hubQueueReader, hubQueueRoutes } from "./hub-queue";
import { ZeroIndexerHub } from "./zero-indexer-hub";
import { PostgresAttestationStore } from "./attestation/store";
import { attestationReader, attestationRoutes } from "./attestation/routes";
import { walletServerReader, walletServerRoutes } from "./wallet-check/routes";
import { AttestationTracker } from "./attestation/tracker";

/**
 * The read-only explorer API.
 *
 * Its endpoints are `ExplorerDataSource` methods over HTTP, returning domain types verbatim, so the
 * Next adapter stays a thin fetch-and-validate and storage can change without touching anything
 * above `data/`. The public `/v1` surface speaks its own wire types instead.
 *
 * This process holds the NEAR Intents JWT and the shared Postgres pools. It is the only public
 * surface on the host; the node's RPC port and Postgres are never published.
 *
 * Configuration is read and checked in `app/config.ts`. This file builds the shared sources, then
 * mounts every route group in order: the bearer gate first, because Hono applies middleware only
 * to routes registered after it.
 */

// A second primary on one database is refused at boot (`api-role.ts`).
if (IS_PRIMARY && USE_POSTGRES) {
  await claimPrimary(createPool(DATABASE_URL, { max: 1 }), log);
}
log(
  ROLE.role === "primary"
    ? "role: primary — runs the background jobs"
    : `role: replica — no background jobs; live state read from ${ROLE.primaryUrl}`,
);

const store = await createCrossChainStore(log);

/**
 * One node-map snapshot reader for the whole process: the private `/chain/network/*` routes the
 * `/network` page reads and the public `/v1/nodes*` both derive from it, so the two cannot
 * disagree about a row and the snapshot is rebuilt once per window, not once per surface.
 */
const netmapReader = USE_POSTGRES ? createNetmapReader(DATABASE_URL) : undefined;

const ingestDeps: IngestDeps = {
  store,
  midgardVenues: MIDGARD_VENUES,
  intentsJwt: INTENTS_JWT,
  // The slot is shared with any other process holding the key (a one-off repair); a pool is
  // lazy, so a replica that never polls never connects.
  intentsLimiter: new RateLimiter(
    INTENTS_MIN_INTERVAL_MS,
    USE_POSTGRES
      ? venueSlot(
          createPool(DATABASE_URL, {
            max: 1,
            statement_timeout: 5_000,
            connectionTimeoutMillis: 5_000,
          }),
          "near-intents",
          INTENTS_MIN_INTERVAL_MS,
        )
      : undefined,
  ),
  now: () => Date.now(),
  log,
};

/**
 * The bearer check, constant-time. Caddy also fronts this service; checking here as well means a
 * misconfigured proxy cannot expose the data routes.
 */
const auth = bearerAuth(TOKEN);

const app = new Hono();

/**
 * Default-deny: the token is required unless a path is listed in `server/public-paths.ts` (with
 * the reason for each entry), so forgetting to allowlist a new public prefix answers 401 rather
 * than silently publishing a private one.
 */
app.use("*", async (c: Context, next: Next) => {
  const pathname = new URL(c.req.url).pathname;
  if (isPublicPath(pathname)) return next();
  return auth.requireToken(c, next);
});

/**
 * How a replica reaches the primary: in-network, with this service's own bearer header. The
 * primary holds the same token, so no new credential exists.
 */
const primaryLink =
  ROLE.role === "replica" ? { url: ROLE.primaryUrl, authorization: auth.header() } : undefined;
/** The primary's live price and 24-hour counts, polled; `live-state.ts`. */
const remoteLiveState = primaryLink ? new RemoteLiveState({ ...primaryLink, log }) : undefined;
remoteLiveState?.start();

const { chainIndex, publicChainIndex } = createChainIndexStores();
/** The node clients and live figures; absent without `NODE_RPC_URL`. */
const live = NODE_RPC_URL
  ? createLiveSources({
      nodeRpcUrl: NODE_RPC_URL,
      isTestnet: IS_TESTNET,
      chainIndex,
      publicChainIndex,
      remoteLiveState,
      externalSources: EXTERNAL_SOURCES,
      coingeckoApiKey: process.env.COINGECKO_API_KEY,
      log,
    })
  : undefined;

// The analytics series come from the rollup tables, so they need Postgres, not the node.
if (USE_POSTGRES) {
  // A getter, read per cache fill, because the price tracker warms after boot and ages out. Null on
  // testnet.
  app.route(
    "/",
    analyticsRoutes(DATABASE_URL, NETWORK, {
      spotUsd: () => live?.price?.current()?.usd ?? null,
    }),
  );
  log("analytics routes mounted against the rollup table");
  // The observed-reorg log the follower writes. Postgres, not the node: Zakura has no getchaintips,
  // and only the follower witnessed what it rolled back.
  app.route("/", reorgRoutes(DATABASE_URL, { network: NETWORK }));
  log("reorg routes mounted against the audit log");
  // The chart library's newer series: note trees, transparent days, miner shares, blocks per day.
  app.route("/", chartSeriesRoutes(DATABASE_URL));
  log("chart series routes mounted");

  // The daily-post snapshot and its ledger, on a tiny pool of their own so a slow write cannot hold
  // connections the read path needs. Primary only: the X poster calls the primary, and these routes
  // write its ledger. The price is null before the tracker's first poll and on testnet; a null must
  // reach the snapshot rather than becoming a zero, since a missing figure there means no post.
  if (IS_PRIMARY) {
    const socialPool = createPool(DATABASE_URL, { max: 2 });
    app.route(
      "/",
      socialRoutes({
        pool: socialPool,
        price: () => {
          const quote = live?.price?.current() ?? null;
          return { usd: quote?.usd ?? null, change24hPct: quote?.change24hPct ?? null };
        },
      }),
    );
    log("social routes mounted against the ledger");
  }
}

/**
 * Wrapped-ZEC liquidity pools on other chains, read from DeFiLlama. Needs neither Postgres nor the
 * node, only outbound HTTPS, so it mounts unconditionally under the guarded `/chain/*` prefix. Its
 * figures come from a third party and cannot be checked against the chain, which is why the
 * provenance is in the path and the payload.
 */
if (EXTERNAL_SOURCES) {
  app.route("/", defillamaRoutes());
  log("defillama wrapped-ZEC pool route mounted (third-party figures, 30-minute cache)");
}

/**
 * Market capitalisations for `/compare`. Mainnet only: TAZ has no market, so a testnet deployment
 * must not hold mainnet money data (the page is absent from the testnet frontend too). Independent
 * of `NODE_RPC_URL`, so a node outage does not take the page down.
 */
if (IS_PRIMARY && !IS_TESTNET && EXTERNAL_SOURCES) {
  const marketCaps = new MarketCapTracker(
    log,
    // Its own tiny pool: a slow third-party write must not hold connections the request path needs.
    USE_POSTGRES ? createPool(DATABASE_URL, { max: 2 }) : undefined,
    process.env.COINGECKO_API_KEY,
  );
  marketCaps.start();
  app.route("/", marketRoutes(marketCaps));
  log("market-cap routes mounted");
} else if (primaryLink && !IS_TESTNET) {
  // The poller is the primary's; a replica answers with the primary's snapshot, read when asked.
  app.route("/", primaryProxyRoutes([MARKET_ASSETS_PATH], primaryLink));
  log("market-cap route mounted (the primary's, proxied)");
}

// The ZIP index is protocol documentation, so both networks' APIs serve it (unlike the market
// tracker above).
if (IS_PRIMARY && EXTERNAL_SOURCES) {
  const zipIndex = new ZipIndexTracker({
    githubApiBase: (process.env.ZIPS_GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, ""),
    rawBase: (process.env.ZIPS_RAW_URL ?? "https://raw.githubusercontent.com").replace(/\/$/, ""),
    log,
    now: Date.now,
    fetch: globalThis.fetch,
  });
  zipIndex.start();
  app.route("/", zipsRoutes(zipIndex));
  log("zip-index routes mounted");
} else if (primaryLink) {
  app.route("/", primaryProxyRoutes([ZIP_INDEX_PATH], primaryLink));
  log("zip-index route mounted (the primary's, proxied)");
}

/**
 * The Zcash Name System registry (zcashnames.com), for name search and the unified-address name
 * chip. Mainnet only: its names point at mainnet addresses. It needs the chain index, because a
 * name is published only once its transaction is found there; without Postgres it does not start.
 * The pin is configuration, so a key rotation is an env change, but it defaults to the known key: a
 * missing variable must never mean "trust whatever the server says". Primary only: the tracker
 * polls the registry. A replica that serves `/v1/names` copies the primary's whole table instead.
 */
let znsNames: ZnsNameSource | undefined;
if (IS_PRIMARY && !IS_TESTNET && EXTERNAL_SOURCES && chainIndex) {
  const zns = new ZnsTracker({
    url: (process.env.ZNS_URL ?? ZNS_MAINNET_URL).replace(/\/$/, ""),
    pinnedViewingKey: process.env.ZNS_VIEWING_KEY ?? ZNS_MAINNET_VIEWING_KEY,
    txBlocks: (txids) => chainIndex.txBlocks(txids),
    tipHeight: () => chainIndex.tipHeight(),
    fetch: globalThis.fetch,
    now: Date.now,
    log,
  });
  zns.start();
  app.route("/", znsRoutes(zns));
  app.route("/", znsNamesRoutes(zns));
  znsNames = zns;
  log("zns name routes mounted");
} else if (primaryLink && !IS_TESTNET && EXTERNAL_SOURCES && PUBLIC_API_ENABLED) {
  const remote = new RemoteZnsNames({ ...primaryLink, log });
  remote.start();
  znsNames = remote;
  log("zns name table read from the primary");
}

if (!EXTERNAL_SOURCES) {
  log("EXTERNAL_SOURCES=0 — no prices, market caps, venues, ZIP index or names are polled");
}

/**
 * Without a node but with a database (a self-hosted copy of the open dataset), the index answers
 * the chain reads it holds, as of its newest block. Production always has a node.
 */
const indexOnly =
  !live && chainIndex && publicChainIndex
    ? {
        chainIndex,
        site: new IndexChainSource(chainIndex, NETWORK),
        public: new IndexChainSource(publicChainIndex, NETWORK),
      }
    : undefined;

/**
 * The zero-indexer hub, asked only about a transaction neither the index nor the node knows. One
 * client per process, so the site's reader and the public one share its cache and budget; each
 * reader checks existence on its own surface's pools. Unconfigured, nothing is built or mounted:
 * no route, no `/v1` lookup, no work.
 */
const zeroIndexerHub =
  ZERO_INDEXER_HUB_URL && live ? new ZeroIndexerHub({ url: ZERO_INDEXER_HUB_URL }) : undefined;
log(zeroIndexerHub ? "zero-indexer hub configured" : "no zero-indexer hub asked");
const hubReaderFor = (
  hub: ZeroIndexerHub,
  node: NonNullable<typeof live>["chainSource"],
  index: typeof chainIndex,
): HubQueueReader =>
  hubQueueReader({
    hub,
    known: async (txid) =>
      ((await index?.txBlocks([txid]))?.has(txid) ?? false) ||
      (await node.getRawTransactionHex(txid)) !== undefined,
    tipHeight: () => node.getTipHeight(),
  });
const publicHubQueue =
  zeroIndexerHub && live
    ? hubReaderFor(zeroIndexerHub, live.publicChainSource, publicChainIndex)
    : undefined;

/**
 * The hub enclave's attestation record (`attestation/`). Every role serves it from the table; only
 * the primary checks the hub, every ten minutes, and only where a hub is configured (mainnet, the
 * internet sources on). On a pool of its own, so a slow read never holds a request-path connection.
 */
const attestations =
  USE_POSTGRES && !IS_TESTNET
    ? (() => {
        const store = new PostgresAttestationStore(
          createPool(DATABASE_URL, { max: 2, statement_timeout: 5_000 }),
        );
        if (IS_PRIMARY && ZERO_INDEXER_HUB_URL) {
          new AttestationTracker({ endpoint: ZERO_INDEXER_HUB_URL, store, log }).start();
          log("hub attestation tracker started");
        }
        return attestationReader(store, ZERO_INDEXER_HUB_URL ?? null);
      })()
    : undefined;
if (attestations) app.route("/", attestationRoutes(attestations));

/**
 * What the hourly wallet server check found (`wallet-check/`). Its own process writes the tables; here
 * they are only read, on a pool of their own.
 */
const walletServers =
  USE_POSTGRES && !IS_TESTNET
    ? walletServerReader(createPool(DATABASE_URL, { max: 2, statement_timeout: 5_000 }))
    : undefined;
if (walletServers) app.route("/", walletServerRoutes(walletServers));

// Chain reads from the node.
if (live) {
  mountNodeRoutes(app, { live, chainIndex, store, netmapReader, log });
  if (zeroIndexerHub) {
    app.route("/", hubQueueRoutes(hubReaderFor(zeroIndexerHub, live.chainSource, chainIndex)));
  }
} else if (indexOnly) {
  // Read once: without a node nothing is added, so the newest stored block stays the newest.
  const tip = await indexOnly.chainIndex.tipHeight();
  const tipRow = tip === null ? undefined : await indexOnly.chainIndex.blockAt(tip);
  mountIndexOnlyRoutes(app, {
    source: indexOnly.site,
    chainIndex: indexOnly.chainIndex,
    log,
    tipTimeMs: tipRow ? tipRow.pools.timestamp * 1000 : null,
  });
} else {
  log("NODE_RPC_URL unset — chain routes not mounted, those pages stay on fixtures");
}

// The primary's mempool recorder and, on mainnet, its day-grained chain trackers (`app/jobs.ts`).
if (IS_PRIMARY && USE_POSTGRES && NODE_RPC_URL) {
  if (!IS_TESTNET) startChainTrackers(DATABASE_URL, NODE_RPC_URL, log);
  startMempoolRecorder(DATABASE_URL, NODE_RPC_URL, log);
}

/**
 * The public, keyless `/v1` surface, mounted only when PUBLIC_API_ENABLED=1. `/v1` is on the
 * public-paths allowlist, so the default-deny gate lets it through by design. The sub-app is also
 * built for the agent, which dispatches to it in-process.
 */
const v1App = createV1App({
  store,
  publicChainSource: live?.publicChainSource,
  publicIndexSource: indexOnly?.public,
  publicChainIndex,
  price: live?.price,
  stats24h: live?.stats24h,
  netmapReader,
  hubQueue: publicHubQueue,
  attestations,
  walletServers,
  znsNames,
  log,
});

if (v1App && PUBLIC_API_ENABLED) {
  // NOTE the "/" mount: the routes declare their own full /v1/... paths.
  app.route("/", v1App);
  // The public MCP server: tools generated from the /api-docs catalogue, all dispatched in-process
  // to the app just mounted. Mainnet only, like the public /v1.
  if (!IS_TESTNET) {
    app.route("/", mcpRoutes({ v1: v1App, version: V1_VERSION }));
    log("PUBLIC /mcp mounted — stateless, keyless, tools generated from the /v1 catalogue");
  }
  log("PUBLIC /v1 mounted — keyless by design; rate limiting is Caddy's job plus in-process memos");
} else {
  log("PUBLIC_API_ENABLED unset — /v1 not mounted");
}

if (AGENT_ENABLED && v1App) {
  mountAgent(app, { v1App, auth, log });
} else if (AGENT_ENABLED) {
  log("AGENT_ENABLED set but /v1 sub-app unavailable — /agent not mounted");
}

/**
 * OAuth discovery answers 404, meaning "this server needs no login". Behind the token gate these
 * paths would answer 401, and an MCP client probing `/.well-known/oauth-protected-resource` could
 * read that as "OAuth required" and refuse to connect to a keyless server.
 */
app.all("/.well-known/*", (c) => c.json({ error: "not_found" }, 404));

/**
 * Unauthenticated so the container healthcheck can reach it, and therefore thin: `lastError` holds
 * upstream messages and is returned only to a caller holding the bearer token.
 *
 * Always 200, even when a venue is dormant: a red healthcheck would restart a healthy container.
 */
app.get("/health", async (c) => {
  const now = Math.floor(Date.now() / 1000);
  const authorised = auth.isAuthorized(c);
  const venues = (await store.health(ALL_PROTOCOLS, now)).map((v) => ({
    ...v,
    // Derived from configuration: a venue with no base URL is disabled, which is different from
    // "failing".
    enabled: v.protocol === "near-intents" ? Boolean(INTENTS_JWT) : v.protocol in MIDGARD_VENUES,
    ...(authorised ? {} : { lastError: undefined }),
  }));
  return c.json({
    ok: true,
    transfers: await store.count(),
    persistent: USE_POSTGRES,
    venues,
    asOf: now,
  });
});

/*
 * The /crosschain surface is mainnet-only: no venue bridges testnet ZEC, so there is nothing it
 * could honestly answer on testnet. Nor without the off-chain sources: no venue is polled, and an
 * empty store would read as "no transfers" for a source that is not collected here.
 */
if (!IS_TESTNET && EXTERNAL_SOURCES) app.route("/", crosschainRoutes(store));

/**
 * Registered last, so it answers only what no group above did. A deployment without a node or the
 * off-chain sources leaves some private groups unmounted; their paths answer "not configured" (503)
 * rather than 404, which the site would read as "does not exist". With every source configured, as
 * in production, it is not registered and an unknown path stays a loud 404.
 */
if (!NODE_RPC_URL || !EXTERNAL_SOURCES) {
  for (const prefix of ["/chain/*", "/crosschain/*"]) {
    app.all(prefix, (c) => notConfigured(c, "this source"));
  }
}

const drain = createDrain(app.fetch);
// `serve` types its result for HTTP/2 too; without a custom `createServer` it is a plain HTTP server.
const server = serve({ fetch: drain.fetch, port: PORT }, (info) => {
  log(`api listening on :${info.port}`);
}) as Server;

// Backfill and head polling share one Intents rate limiter, so they queue against each other
// instead of racing for the same per-key budget. The backfill checkpoints every page and skips
// itself once complete, so it is a no-op on restart.
void (async () => {
  // Poll first so the head is live immediately; the historical walk fills in behind it. Primary
  // only: a venue key's rate limit is per key, so a second poller holding it would fail most calls.
  const polls = IS_PRIMARY && EXTERNAL_SOURCES;
  const stop = polls ? startPolling(ingestDeps) : () => undefined;
  if (polls) void backfillUntilComplete(ingestDeps);
  const shutDown = async (): Promise<void> => {
    stop();
    // The store closes only after the last request that may be reading it.
    if (!(await drain.drain(server))) log("requests still open at the deadline were cut");
    await store.close();
  };
  let stopping = false;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      // A second signal means now.
      if (stopping) process.exit(1);
      stopping = true;
      log(`${signal} received, finishing requests in flight`);
      void shutDown()
        .catch((error: unknown) => log(`shutdown: ${String(error)}`))
        .finally(() => process.exit(0));
    });
  }
})();
