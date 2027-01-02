import type { Hono } from "hono";
import type { Pool } from "pg";
import { IRONWOOD_ACTIVATION_HEIGHT_BY_NETWORK } from "../analytics-routes";
import type { NodeChainSource } from "../chain-source";
import type { ChainIndexStore } from "../chain-index-store";
import type { CrossChainStorePort } from "../crosschain-store";
import type { HubQueueReader } from "../hub-queue";
import { FOLLOW_IDLE_MS } from "../follow";
import { PostgresFxRates } from "../fx-rates";
import type { createNetmapReader } from "../netmap/snapshot";
import { createPool } from "../pg-pool";
import { V1_ADDRESS_WINDOW_PATHS, v1AddressWindowRoutes } from "../v1/address-windows";
import {
  ADDRESS_EXPORTS_AT_ONCE,
  V1_ADDRESS_EXPORT_PATH,
  v1AddressExportRoutes,
} from "../v1/export/address-route";
import { V1_SERIES_PATHS, v1SeriesRoutes } from "../v1/analytics-series";
import { createMinersReader } from "../miners-routes";
import { V1_MINERS_PATH, v1MinersRoutes } from "../v1/miners";
import { V1_MINING_POOL_PATHS, v1MiningPoolRoutes } from "../v1/mining-pools";
import { V1_MINING_PATH, v1MiningRoutes } from "../v1/mining";
import { V1_NODES_PATHS, v1NodesRoutes } from "../v1/network-nodes";
import { V1_ATTESTATIONS_PATHS, v1AttestationRoutes } from "../v1/attestations";
import { V1_WALLET_SERVERS_PATH, v1WalletServerRoutes } from "../v1/wallet-servers";
import type { AttestationReader } from "../attestation/routes";
import type { WalletServerReader } from "../wallet-check/routes";
import { V1_NAMES_PATH, v1NameRoutes } from "../v1/names";
import type { ZnsNameSource } from "../zns-names";
import { reorgHistoryReader } from "../v1/reorg-history";
import { type V1ChainPort, type V1Extension, v1Routes } from "../v1/routes";
import { V1_TRANSPARENT_PATH, v1TransparentRoutes } from "../v1/transparent-series";
import { V1_FEE_CONVENTION_PATH, v1FeeConventionRoutes } from "../v1/fee-convention";
import {
  V1_EXCHANGE_FLOWS_PATH,
  V1_EXCHANGE_MOVEMENTS_PATH,
  v1ExchangeFlowsRoutes,
} from "../v1/exchange-flows";
import { V1_EXCHANGE_RESERVES_PATH, v1ExchangeReservesRoutes } from "../v1/exchange-reserves";
import { V1_COIN_AGE_PATH, v1CoinAgeRoutes } from "../v1/coin-age";
import { V1_COIN_AGE_SPENT_PATH, v1CoinAgeSpentRoutes } from "../v1/coin-age-spent";
import { V1_QUANTUM_PATH, v1QuantumRoutes } from "../v1/quantum";
import { PostgresAnalyticsData } from "../v1/windowed/data";
import { loadMempoolKinds } from "../mempool-kind";
import { createMempoolReader, type MempoolReader } from "../mempool-listing";
import { HttpNodeRpc } from "../node-rpc";
import {
  V1_MEMPOOL_TRANSACTIONS_PATH,
  v1MempoolTransactionsRoutes,
} from "../v1/mempool-transactions";
import { V1_UNSPENT_PATH, unspentIndex, v1UnspentRoutes } from "../v1/unspent";
import { V1_RICH_LIST_MONTHS_PATHS, v1RichListMonthsRoutes } from "../v1/rich-list-months";
import { V1_DAY_FACTS_PATHS, v1DayFactsRoutes } from "../v1/day-facts";
import { V1_MEMPOOL_WAITS_PATH, v1MempoolWaitsRoutes } from "../v1/mempool-waits";
import { createWindowAdmission } from "../v1/windowed/admission";
import { WINDOWED_ANALYTICS_PATHS, windowedAnalyticsRoutes } from "../v1/windowed/routes";
import {
  AGENT_ENABLED,
  DATABASE_URL,
  INTENTS_JWT,
  IS_TESTNET,
  MIDGARD_VENUES,
  NETWORK,
  NODE_RPC_URL,
  PUBLIC_API_ENABLED,
  USE_POSTGRES,
} from "./config";
import { SITE_URL } from "@/lib/network";
import type { LivePrice, LiveStats24h } from "./live";

/** What the `/v1` sub-app reads from the rest of the process. */
export interface V1AppDeps {
  store: CrossChainStorePort;
  publicChainSource: NodeChainSource | undefined;
  /** Without a node: the index's answers for the chain routes (`IndexChainSource`). */
  publicIndexSource?: V1ChainPort | undefined;
  publicChainIndex: ChainIndexStore | undefined;
  price: LivePrice | undefined;
  stats24h: LiveStats24h | undefined;
  netmapReader: ReturnType<typeof createNetmapReader> | undefined;
  /** The zero-indexer hub's answer for a transaction 404 (`hub-queue.ts`). */
  hubQueue?: HubQueueReader | undefined;
  /** The hub enclave's attestation record, shared with the private route. */
  attestations?: AttestationReader | undefined;
  /** The hourly check of public light wallet servers, shared with the private route. */
  walletServers?: WalletServerReader | undefined;
  /** Where names point: the primary's own table, or a replica's copy of it. */
  znsNames?: ZnsNameSource | undefined;
  log: (message: string) => void;
}

/**
 * The windowed analytics on the public `/v1`. Mainnet and Postgres only. Mounted for the agent too,
 * which reads its cross-chain totals in-process, so Zeno quotes what an API or MCP reader gets.
 *
 * Its own pool, so public traffic can never take a connection the site or ingestion need. The cost
 * bound is the admission gate in `windowedAnalyticsRoutes`, not the pool size: at most two uncached
 * window queries run at once, a few wait briefly, the rest get a 503 with Retry-After before
 * touching the database, and cached answers are always served. Caddy's `v1_analytics` zone is the
 * per-address half.
 */
function publicAnalytics(deps: V1AppDeps): V1Extension[] {
  if (!((PUBLIC_API_ENABLED || AGENT_ENABLED) && USE_POSTGRES && !IS_TESTNET)) return [];
  // Sized for the admitted requests' own parallel sub-queries: the cost bound is the admission
  // gate, not this pool, because rationing connections would make each request starve waiting for
  // its own second connection.
  const pool = createPool(DATABASE_URL, {
    max: 8,
    statement_timeout: 20_000,
    connectionTimeoutMillis: 15_000,
  });
  const fx = new PostgresFxRates(pool, deps.log);
  fx.start();
  const admission = createWindowAdmission();
  return [
    {
      routes: windowedAnalyticsRoutes({
        data: new PostgresAnalyticsData(pool, deps.store, fx),
        log: deps.log,
        admission,
      }),
      endpoints: Object.values(WINDOWED_ANALYTICS_PATHS),
    },
    // How long transactions waited in our mempool, from the day counts the primary's tracker keeps.
    {
      routes: v1MempoolWaitsRoutes({ pool, admission }),
      endpoints: [V1_MEMPOOL_WAITS_PATH],
    },
  ];
}

/**
 * The pending list's one shared read. A node client of its own, because the listing needs a
 * shorter wait and a size cap the block reads do not, and a single connection for the kinds, which
 * give up quickly: they are the part the list can do without.
 */
function mempoolReader(log: V1AppDeps["log"]): MempoolReader | undefined {
  if (!NODE_RPC_URL) return undefined;
  const node = new HttpNodeRpc(NODE_RPC_URL, {
    timeoutMs: 3_000,
    maxResponseBytes: 8 * 1024 * 1024,
  });
  const pool = USE_POSTGRES
    ? createPool(DATABASE_URL, {
        max: 1,
        statement_timeout: 5_000,
        // The list stops waiting well before the server gives up.
        query_timeout: 1_500,
        connectionTimeoutMillis: 1_000,
      })
    : undefined;
  return createMempoolReader({
    listing: () => node.getRawMempoolVerbose(),
    ...(pool ? { kinds: (txids) => loadMempoolKinds(pool, txids) } : {}),
    log,
  });
}

/**
 * An address's unspent outputs. A node client of its own, whose size cap is above the longest list
 * the endpoint may ask for (10,000 outputs are 2.3 MB), and two connections for the count.
 */
function unspentRoutes(): Hono {
  return v1UnspentRoutes({
    network: NETWORK,
    node: NODE_RPC_URL
      ? new HttpNodeRpc(NODE_RPC_URL, { timeoutMs: 10_000, maxResponseBytes: 8 * 1024 * 1024 })
      : undefined,
    index: USE_POSTGRES
      ? unspentIndex(
          createPool(DATABASE_URL, {
            max: 2,
            statement_timeout: 5_000,
            connectionTimeoutMillis: 3_000,
          }),
        )
      : undefined,
  });
}

/**
 * The route groups published under `/v1` beyond its core. Each that reads Postgres beyond a memo
 * has its own small pool, so no public crowd can hold a connection the site or the follower needs.
 */
function v1Extensions(
  deps: V1AppDeps,
  analytics: V1Extension[],
  v1Pool: Pool | undefined,
  seriesPool: Pool | undefined,
): V1Extension[] {
  const out: V1Extension[] = [
    ...analytics,
    // Mounted without a node too, where it answers 503 like every other mempool read.
    {
      routes: v1MempoolTransactionsRoutes(mempoolReader(deps.log)),
      endpoints: [V1_MEMPOOL_TRANSACTIONS_PATH],
    },
  ];
  // An agent alone does not mount it: a list of outputs answers no question Zeno is asked.
  if (PUBLIC_API_ENABLED) out.push({ routes: unspentRoutes(), endpoints: [V1_UNSPENT_PATH] });
  if (seriesPool) {
    out.push({
      routes: v1SeriesRoutes({
        pool: seriesPool,
        ironwoodActivationHeight: IRONWOOD_ACTIVATION_HEIGHT_BY_NETWORK[NETWORK],
        site: SITE_URL[NETWORK],
      }),
      endpoints: V1_SERIES_PATHS,
    });
  }
  // Transparent volume and active addresses: memo-backed like the series, from the tables the
  // primary's transparent tracker keeps (a replica reads them and computes nothing).
  if (seriesPool && !IS_TESTNET) {
    out.push({
      routes: v1TransparentRoutes({ pool: seriesPool }),
      endpoints: [V1_TRANSPARENT_PATH],
    });
    // Fees against ZIP 317's convention: memo-backed the same way, from the tables the primary's
    // fee-convention tracker keeps.
    out.push({
      routes: v1FeeConventionRoutes({ pool: seriesPool }),
      endpoints: [V1_FEE_CONVENTION_PATH],
    });
    // The labelled exchange addresses' daily balances, from the table the primary's reserve
    // tracker keeps, plus the days above its watermark read live: memo-backed the same way.
    out.push({
      routes: v1ExchangeReservesRoutes({ pool: seriesPool }),
      endpoints: [V1_EXCHANGE_RESERVES_PATH],
    });
    // ZEC into and out of those addresses, from the flows the primary's label-flow tracker
    // classifies as it stores each transaction.
    out.push({
      routes: v1ExchangeFlowsRoutes({
        pool: seriesPool,
        // The ranking queries per request: two connections of its own, a short bound.
        movementsPool: createPool(DATABASE_URL, {
          max: 2,
          statement_timeout: 10_000,
          connectionTimeoutMillis: 10_000,
        }),
      }),
      endpoints: [V1_EXCHANGE_FLOWS_PATH, V1_EXCHANGE_MOVEMENTS_PATH],
    });
    // Coin age: memo-backed the same way, from the matrix the primary's coin-age tracker keeps.
    out.push({ routes: v1CoinAgeRoutes({ pool: seriesPool }), endpoints: [V1_COIN_AGE_PATH] });
    // Old coins spent: the same matrix banded by spend day, memo-backed the same way.
    out.push({
      routes: v1CoinAgeSpentRoutes({ pool: seriesPool }),
      endpoints: [V1_COIN_AGE_SPENT_PATH],
    });
    // Block timing, the largest transactions, versions and output types of any period: the day tables
    // the primary's tracker keeps. A short window and a ranking query per request, so those have two
    // connections of their own.
    out.push({
      routes: v1DayFactsRoutes({
        pool: seriesPool,
        windowPool: createPool(DATABASE_URL, {
          max: 2,
          statement_timeout: 10_000,
          connectionTimeoutMillis: 5_000,
        }),
      }),
      endpoints: V1_DAY_FACTS_PATHS,
    });
    out.push({
      routes: v1RichListMonthsRoutes({ pool: seriesPool }),
      endpoints: V1_RICH_LIST_MONTHS_PATHS,
    });
    // Quantum readiness: the quantum tracker's key split and spend cost, and the live
    // post-quantum balance, held a minute.
    out.push({ routes: v1QuantumRoutes({ pool: seriesPool }), endpoints: [V1_QUANTUM_PATH] });
  }
  // The crawler is mainnet-only; the node list reads the snapshot the /network page reads.
  if (deps.netmapReader && !IS_TESTNET) {
    out.push({ routes: v1NodesRoutes(deps.netmapReader), endpoints: V1_NODES_PATHS });
  }
  // The hub enclave's attestation record: read from the table the primary's tracker keeps.
  if (deps.attestations && !IS_TESTNET) {
    out.push({ routes: v1AttestationRoutes(deps.attestations), endpoints: V1_ATTESTATIONS_PATHS });
  }
  if (deps.walletServers && !IS_TESTNET) {
    out.push({
      routes: v1WalletServerRoutes(deps.walletServers),
      endpoints: [V1_WALLET_SERVERS_PATH],
    });
  }
  // Mounted without a source too, where every lookup is refused. An agent alone does not mount it:
  // Zeno looks no name up, because a name is a payment instruction from a third party's registry.
  if (PUBLIC_API_ENABLED && !IS_TESTNET) {
    out.push({ routes: v1NameRoutes(deps.znsNames), endpoints: [V1_NAMES_PATH] });
  }
  // Its halving and price are mainnet's.
  if (deps.publicChainSource && !IS_TESTNET) {
    out.push({
      routes: v1MiningRoutes({
        chain: deps.publicChainSource,
        pool: v1Pool ?? null,
        price: deps.price ?? null,
      }),
      endpoints: [V1_MINING_PATH],
    });
  }
  // The address walks are the costliest public reads: two connections of their own, 20 s
  // statements, and a caller waits at most 5 s for a connection before a 503.
  if (PUBLIC_API_ENABLED && USE_POSTGRES && !IS_TESTNET) {
    out.push({
      routes: v1AddressWindowRoutes({
        pool: createPool(DATABASE_URL, {
          max: 2,
          statement_timeout: 20_000,
          connectionTimeoutMillis: 5_000,
        }),
      }),
      endpoints: V1_ADDRESS_WINDOW_PATHS,
    });
  }
  // An address's whole history as a file: the tip and count on the core pool, the walk on
  // connections of its own with 10 s per batch, a caller waiting at most 5 s for one. Sized to
  // the admission gate, which is the real bound.
  if (PUBLIC_API_ENABLED && USE_POSTGRES && !IS_TESTNET && v1Pool) {
    out.push({
      routes: v1AddressExportRoutes({
        pool: v1Pool,
        walkPool: createPool(DATABASE_URL, {
          max: ADDRESS_EXPORTS_AT_ONCE,
          statement_timeout: 10_000,
          connectionTimeoutMillis: 5_000,
        }),
      }),
      endpoints: [V1_ADDRESS_EXPORT_PATH],
    });
  }
  // Who mined a window, from the per-day table the primary's tracker keeps: a sum over day rows,
  // but every distinct window is a query, so two connections of its own. Mounted for the agent too,
  // which reads it in-process; a replica computes nothing.
  if ((PUBLIC_API_ENABLED || AGENT_ENABLED) && USE_POSTGRES && !IS_TESTNET) {
    out.push({
      routes: v1MinersRoutes({
        pool: createPool(DATABASE_URL, {
          max: 2,
          statement_timeout: 10_000,
          connectionTimeoutMillis: 5_000,
        }),
      }),
      endpoints: [V1_MINERS_PATH],
    });
    // The `/miners` page by reviewed pool, and the NSM: the page's own memoised reads over a closed
    // set of windows, plus a pool's older blocks by cursor, each a bounded walk. Two connections of
    // their own, so a public crowd cannot take one the page needs.
    const chain = deps.publicChainSource;
    out.push({
      routes: v1MiningPoolRoutes({
        reader: createMinersReader({
          pool: createPool(DATABASE_URL, {
            max: 2,
            statement_timeout: 15_000,
            connectionTimeoutMillis: 5_000,
          }),
          ...(chain ? { nsmAtTip: () => chain.getNsmAtTip() } : {}),
          log: deps.log,
        }),
        price: deps.price ?? null,
      }),
      endpoints: V1_MINING_POOL_PATHS,
    });
  }
  return out;
}

/**
 * The `/v1` sub-app, or undefined when neither the public API nor the agent needs it. Its routes
 * declare their full `/v1/...` paths, so it mounts at `/`.
 */
export function createV1App(deps: V1AppDeps): Hono | undefined {
  if (!(PUBLIC_API_ENABLED || AGENT_ENABLED)) return undefined;
  const analytics = publicAnalytics(deps);
  // Its own small pool with a statement timeout: a public query must never pin a core, and the
  // private routes' pools must never be starved by public traffic.
  const v1Pool = USE_POSTGRES
    ? createPool(DATABASE_URL, {
        max: 4,
        statement_timeout: 5_000,
        // A caller that cannot get a connection is answered 503 rather than queued without end.
        connectionTimeoutMillis: 10_000,
      })
    : undefined;
  /*
   * Memo-backed daily series: one query per series per ten minutes, single-flight, so their cost is
   * set by the memo, not by traffic. On a pool of their own with a 30 s bound rather than the /v1
   * pool's 5 s, because every memo refresh is a cold run and some take longer than 5 s cold.
   */
  const seriesPool = USE_POSTGRES
    ? createPool(DATABASE_URL, {
        max: 3,
        statement_timeout: 30_000,
        connectionTimeoutMillis: 15_000,
      })
    : undefined;
  const { publicChainSource, publicChainIndex, price, stats24h } = deps;
  return v1Routes({
    ...(publicChainSource
      ? { chain: publicChainSource }
      : deps.publicIndexSource
        ? { chain: deps.publicIndexSource }
        : {}),
    network: NETWORK,
    store: deps.store,
    ...(v1Pool ? { pool: v1Pool } : {}),
    extras: {
      ...(price ? { price } : {}),
      ...(stats24h ? { stats24h } : {}),
    },
    enabledProtocols: {
      maya: "maya" in MIDGARD_VENUES,
      thorchain: "thorchain" in MIDGARD_VENUES,
      "near-intents": Boolean(INTENTS_JWT),
    },
    reorgPollSeconds: FOLLOW_IDLE_MS / 1000,
    ...(seriesPool ? { reorgHistory: reorgHistoryReader(seriesPool, NETWORK) } : {}),
    ...(publicChainIndex ? { chainIndex: publicChainIndex } : {}),
    ...(deps.hubQueue ? { hubQueue: deps.hubQueue } : {}),
    extensions: v1Extensions(deps, analytics, v1Pool, seriesPool),
  });
}
