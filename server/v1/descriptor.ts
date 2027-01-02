import { Hono } from "hono";
import type { UpgradeNetwork } from "@/domain";
import { COIN, SITE_URL } from "@/lib/network";
import { ONION_API_URL } from "@/lib/onion";
import { coreRouteErrors, rejectUnknownParams, setCache } from "./http";
import { exportsDescriptor } from "./export/describe";
import { servedOn } from "./network-surface";

export const V1_VERSION = "1.0.0-beta";

/**
 * The tighter per-endpoint limits Caddy enforces on the costliest public reads, and on name lookups,
 * where they slow down guessing through the names rather than bound a cost. Published in the
 * descriptor and applied again inside the MCP server (whose calls reach these endpoints
 * in-process, past Caddy). `v1-routes.test.ts` holds these figures to the Caddyfile.
 */
export const V1_EXPENSIVE_LIMITS = {
  // Tighter, on top of the general /v1 limits, for the endpoints that can scan a window of
  // history rather than read one row. Listed even when those endpoints are not mounted
  // so the shape of this object never depends on deployment configuration.
  windowedAnalytics: {
    appliesTo: [
      "/v1/analytics/activity",
      "/v1/analytics/shielding-flow",
      "/v1/analytics/migrations",
      "/v1/analytics/miners",
      "/v1/analytics/blocks",
      "/v1/analytics/largest",
      "/v1/crosschain/aggregate",
      "/v1/mempool/waits",
    ],
    perIpBurst: { events: 3, windowSeconds: 1 },
    perIpSustained: { events: 30, windowSeconds: 60 },
    globalCeiling: { events: 600, windowSeconds: 60 },
  },
  // A block-list page the index cannot state yet is read from the node, one block per row,
  // so these keep one caller's paging from taking the node's public capacity. Pages
  // normally come from the index.
  blockList: {
    appliesTo: ["/v1/blocks"],
    perIpBurst: { events: 5, windowSeconds: 1 },
    perIpSustained: { events: 60, windowSeconds: 60 },
    globalCeiling: { events: 600, windowSeconds: 60 },
  },
  // The tightest, for one address walked over a window — the costliest public reads.
  addressWindows: {
    appliesTo: [
      "/v1/addresses/{address}/activity",
      "/v1/addresses/{address}/extremes",
      "/v1/addresses/{address}/balance",
    ],
    perIpBurst: { events: 2, windowSeconds: 1 },
    perIpSustained: { events: 10, windowSeconds: 60 },
    globalCeiling: { events: 120, windowSeconds: 60 },
  },
  // An address's whole history as a file: a walk of up to the export's row cap.
  addressExport: {
    appliesTo: ["/v1/addresses/{address}/export"],
    perIpBurst: { events: 1, windowSeconds: 1 },
    perIpSustained: { events: 5, windowSeconds: 60 },
    globalCeiling: { events: 60, windowSeconds: 60 },
  },
  // An address's unspent outputs, which the node lists whole: two reads at a time in the app.
  unspentOutputs: {
    appliesTo: ["/v1/addresses/{address}/unspent"],
    perIpBurst: { events: 5, windowSeconds: 1 },
    perIpSustained: { events: 60, windowSeconds: 60 },
    globalCeiling: { events: 300, windowSeconds: 60 },
  },
  nameLookups: {
    appliesTo: ["/v1/names/{name}"],
    perIpBurst: { events: 5, windowSeconds: 1 },
    perIpSustained: { events: 60, windowSeconds: 60 },
    globalCeiling: { events: 600, windowSeconds: 60 },
  },
} as const;

const V1_LIMITS = {
  perIpBurst: { events: 20, windowSeconds: 1 },
  perIpSustained: { events: 300, windowSeconds: 60 },
  globalCeiling: { events: 3600, windowSeconds: 60 },
} as const;

/**
 * Testnet's own limits: the same per caller, and a third over everyone, for one small process and its
 * own database. Of the tighter groups only the block list and the unspent outputs are served there.
 */
export const V1_TESTNET_LIMITS = {
  ...V1_LIMITS,
  globalCeiling: { events: 1200, windowSeconds: 60 },
  blockList: {
    ...V1_EXPENSIVE_LIMITS.blockList,
    globalCeiling: { events: 200, windowSeconds: 60 },
  },
  unspentOutputs: {
    ...V1_EXPENSIVE_LIMITS.unspentOutputs,
    globalCeiling: { events: 100, windowSeconds: 60 },
  },
} as const;

/**
 * `GET /v1/stream` is one long answer, so besides how often a caller may connect (Caddy's part) it
 * bounds how many connections stay open, which the stream's own process counts (`server/stream/`).
 * The ceiling on connecting is above the connections held, so that everyone can come back within the
 * minute after a restart: a browser's `EventSource` gives up for good on any answer but a 200.
 */
export const V1_STREAM_LIMITS = {
  appliesTo: ["/v1/stream"],
  perIpSustained: { events: 30, windowSeconds: 60 },
  globalCeiling: { events: 1500, windowSeconds: 60 },
  /** Past the first two a new connection ends the oldest; past the last two it is refused. */
  openAtOnce: { perIp: 10, perIpv6Network: 50, allCallers: 1000, allOverTor: 100 },
  /** Over a WebSocket, per connection. Past the messages it is closed. */
  watching: { addresses: 100, postQuantum: 10, messages: 10, windowSeconds: 60 },
} as const;

const STREAMED = {
  mainnet: "blocks, reorgs, pending and mined transactions, and swaps in and out of Zcash",
  testnet: "blocks, reorgs, and pending and mined transactions",
} as const;

/**
 * The ceilings over everyone who comes through Tor (`server/Caddyfile.onion`), a minute each. Apart
 * from the ones above and smaller: a Tor circuit costs nothing to open, so a limit per caller holds
 * nobody back there. Tor can so never use up the ceilings everyone else shares. What it does share is
 * the work itself: exports, for one, run one at a time whoever asked.
 */
export const V1_TOR_CEILINGS = {
  general: 900,
  windowedAnalytics: 60,
  blockList: 120,
  addressWindows: 20,
  addressExport: 6,
  unspentOutputs: 60,
  nameLookups: 120,
  mcp: 450,
  stream: 150,
} as const;

/**
 * `GET /v1`: what the API is, its limits and conventions, every endpoint it serves and the ones it
 * refuses to serve. `extensionEndpoints` are the route groups mounted beside the core, so the list
 * names exactly what is mounted.
 */
export function v1DescriptorRoutes(
  extensionEndpoints: readonly string[],
  network: UpgradeNetwork = "mainnet",
): Hono {
  const app = new Hono();
  app.onError(coreRouteErrors);
  const endpoints = [
    "GET /v1",
    "GET /v1/status",
    "GET /v1/supply",
    "GET /v1/supply/circulating",
    "GET /v1/post-quantum",
    "GET /v1/network/fees",
    "GET /v1/network/halving",
    "GET /v1/prices/daily",
    "GET /v1/chain",
    "GET /v1/blocks",
    "GET /v1/blocks/{heightOrHash}",
    "GET /v1/blocks/{heightOrHash}/transactions",
    "GET /v1/addresses/{address}",
    "GET /v1/addresses/{address}/transactions",
    "GET /v1/rich-list",
    "GET /v1/rich-list/distribution",
    "GET /v1/labels",
    "GET /v1/search",
    "GET /v1/transactions",
    "GET /v1/transactions/{txid}",
    "GET /v1/transactions/{txid}/privacy",
    "GET /v1/crosschain/transfers",
    "GET /v1/crosschain/transfers/top",
    "GET /v1/crosschain/transfers/{id}",
    "GET /v1/crosschain/flows",
    "GET /v1/crosschain/destinations",
    "GET /v1/reorgs",
    "GET /v1/reorgs/summary",
    "GET /v1/mempool/summary",
    "GET /v1/analytics/monthly",
    "GET /v1/reference",
    ...extensionEndpoints.map((p) => `GET ${p}`),
  ].filter((endpoint) => servedOn(network, endpoint.slice("GET ".length)));
  app.get("/v1", (c) => {
    rejectUnknownParams(c, []);
    setCache(c, "descriptor");
    return c.json({
      name: "shieldedscan public API",
      version: V1_VERSION,
      network,
      keyless: true,
      rateLimit: {
        ...(network === "testnet"
          ? { ...V1_TESTNET_LIMITS, stream: V1_STREAM_LIMITS }
          : {
              ...V1_LIMITS,
              ...V1_EXPENSIVE_LIMITS,
              stream: V1_STREAM_LIMITS,
              overTor: {
                note: "at the onion address the limits per IP apply per Tor circuit, and these ceilings over everyone on Tor replace the ones above",
                baseUrl: ONION_API_URL,
                globalCeilings: V1_TOR_CEILINGS,
                windowSeconds: 60,
              },
            }),
        perDay: null,
        perDayReason:
          "a daily per-IP counter means remembering an IP for 24 hours; counters live in memory with 60-second windows and no identity is ever stored. The arithmetic bound is ~432,000/day per IP",
        on429: "Retry-After header plus the standard JSON error envelope",
      },
      conventions: {
        amounts: `integer zatoshis in *_Zat fields; 1 ${COIN[network]} = 100,000,000 zat`,
        nulls:
          "nullable keys are always present; ambiguous nulls carry a reason in the sibling `unknowns` map",
        unknownReasons: [
          "shielded",
          "unmeasured",
          "omitted",
          "nonexistent",
          "indeterminate",
          "stale",
        ],
        pagination: "opaque keyset cursors (nextCursor/prevCursor); no totals, no page numbers",
        shares: "every percentage is {pct, numerator, denominator}",
      },
      endpoints,
      // Not among the endpoints: another process answers it, so this one cannot say that it is there.
      stream: {
        endpoint: "GET /v1/stream",
        type: "text/event-stream",
        webSocket:
          "the same address with an Upgrade: websocket request, where a client can also watch transparent addresses, for what is pending and what is mined",
        note: `${STREAMED[network]} as they happen; served beside this API by a process of its own, which a self-hosted copy may not run`,
      },
      ...(network === "testnet"
        ? {
            testnet:
              "testnet coins are worth nothing, and the chain can be reset; prices, swaps, labels, files and the other endpoints missing here are on mainnet's API",
          }
        : { exports: exportsDescriptor(endpoints) }),
      refused: [
        {
          path: "viewing-key anything",
          reason:
            "a viewing key reveals an entire transaction history; there is no endpoint, no stub, no 501",
        },
        {
          path: "per-address privacy scores or clustering",
          reason: "the payment/change split is a deanonymisation heuristic, not a chain fact",
        },
        {
          path: "the best wallet server",
          reason:
            "/v1/wallet-servers says what each one sent us; a ranking or a recommendation would claim what one request cannot show",
        },
        {
          path: "POST /v1/tips",
          reason: "unverifiable third-party fork claims would poison an observed log",
        },
        {
          path: "GET /v1/transactions/{txid}/linkability",
          reason:
            "amount-and-timing correlation between shieldings and unshieldings is the deanonymisation technique chain-analysis firms sell; serving it keyless would let anyone run it on anyone. The aggregate view (amount distributions over ALL flows) is planned instead — it informs without pointing at a transaction",
        },
        {
          path: "POST /v1/tx/broadcast",
          reason:
            "a broadcast endpoint makes this box a relay and is a write on a read-only surface",
        },
        {
          path: "totals on keyset pages",
          reason: "a COUNT(*) per page view does not survive a real chain",
        },
      ],
      docs: `${SITE_URL[network]}/api-docs`,
      asOf: Math.floor(Date.now() / 1000),
    });
  });
  return app;
}
