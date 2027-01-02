import { headers } from "next/headers";
import { readApiConfig } from "./api-request";
import { createChainApiSource } from "./chain-api-source";
import { createCrossChainApiSource } from "./crosschain-api-source";
import { createCoinAgeSpentSource } from "./coin-age-spent-source";
import { createLargestSource } from "./largest-source";
import { createExchangeFlowsSource } from "./exchange-flows-source";
import { fixtureDataSource } from "./fixture-source";
import type { ExplorerDataSource } from "./source";
import {
  FAULT_HEADER,
  SUPPLY_HEIGHT_HEADER,
  injectFaults,
  overrideSupplyHeight,
  tagTransientFailures,
} from "./source-wrappers";
import { isPublicStage } from "@/lib/site";

export type { CursorPage, CursorQuery, ExplorerDataSource, Paginated } from "./source";
export { ORIGIN_CURSOR } from "./cursor";
export { FilterNotAppliedError } from "./filter-not-applied";

/**
 * Refuses to build a public deployment that would serve fixtures.
 *
 * The fixture fallback below is right for local work and previews. In production it would
 * let a dropped environment variable produce a green build in which every page shows
 * hand-written sample data as the chain, with nothing on screen to say so. Throwing turns
 * that into a red build. Only `NEXT_PUBLIC_STAGE=public` is affected.
 *
 * Both adapters talk to one API through one `readApiConfig`, so there is one pair of names to
 * check and print.
 */
function assertLiveSourcesConfigured(configured: boolean): void {
  if (!isPublicStage || configured) return;
  throw new Error(
    "Refusing to build the public site on fixtures: CROSSCHAIN_API_URL and/or " +
      "EXPLORER_API_TOKEN are not set, so every page would serve hand-written sample data " +
      "as if it were the chain. Set both, or drop NEXT_PUBLIC_STAGE=public if this " +
      "deployment is meant to be a preview.",
  );
}

/**
 * The data source for this deployment: the live API when it is configured, fixtures otherwise.
 * Routes never learn which they got — that is the point of the port.
 *
 * The live source lists every port method explicitly, with no fixture spread underneath, so a
 * method added to `ExplorerDataSource` and not wired here fails to compile instead of quietly
 * serving sample data in production.
 */
function build(tipRevalidateSeconds?: number): ExplorerDataSource {
  return tagTransientFailures(buildUntagged(tipRevalidateSeconds));
}

/**
 * The methods `x-e2e-fault` names for this request. Outside a request (a build, a test) there is
 * no header and nothing fails.
 */
async function faultsForRequest(): Promise<readonly string[]> {
  try {
    return ((await headers()).get(FAULT_HEADER) ?? "").split(",").map((name) => name.trim());
  } catch {
    return [];
  }
}

/** The height `x-e2e-supply-height` names for this request, or null with none or a bad value. */
async function supplyHeightForRequest(): Promise<number | null> {
  try {
    const raw = (await headers()).get(SUPPLY_HEIGHT_HEADER);
    const height = raw === null ? NaN : Number(raw);
    return Number.isSafeInteger(height) && height >= 0 ? height : null;
  } catch {
    return null;
  }
}

function buildUntagged(tipRevalidateSeconds?: number): ExplorerDataSource {
  const config = readApiConfig();
  assertLiveSourcesConfigured(config !== null);
  if (config === null) {
    return process.env.E2E_FAULTS === "1"
      ? injectFaults(
          overrideSupplyHeight(fixtureDataSource, supplyHeightForRequest),
          faultsForRequest,
        )
      : fixtureDataSource;
  }

  const crossChain = createCrossChainApiSource({
    ...config,
    revalidateSeconds: tipRevalidateSeconds,
  });
  const chain = createChainApiSource({ ...config, tipRevalidateSeconds });
  const flows = createExchangeFlowsSource(config);
  const oldCoins = createCoinAgeSpentSource(config);
  const largest = createLargestSource(config);
  return {
    listCrossChainTransfers: (query, filters) => crossChain.listCrossChainTransfers(query, filters),
    getCrossChainTransfer: (id) => crossChain.getCrossChainTransfer(id),
    listCrossChainTransfersForZcashTx: (txid) => crossChain.listCrossChainTransfersForZcashTx(txid),
    getCrossChainFlows: (windowDays) => crossChain.getCrossChainFlows(windowDays),
    getCrossChainChains: () => crossChain.getCrossChainChains(),
    getCrossChainProtocols: (windowDays) => crossChain.getCrossChainProtocols(windowDays),
    getCrossChainTokens: (windowDays) => crossChain.getCrossChainTokens(windowDays),
    countCrossChainTransfers: (filters) => crossChain.countCrossChainTransfers(filters),
    getCrossChainVolume: () => crossChain.getCrossChainVolume(),
    getCrossChainVolumeSeries: () => crossChain.getCrossChainVolumeSeries(),
    getChainInflow: () => crossChain.getChainInflow(),
    getChainOutflow: () => crossChain.getChainOutflow(),
    getVenueMonths: () => crossChain.getVenueMonths(),
    getInflowKinds: () => crossChain.getInflowKinds(),
    getDestinationWindows: () => crossChain.getDestinationWindows(),

    getPools: () => chain.getPools(),
    getSupplyBreakdown: () => chain.getSupplyBreakdown(),
    getPostQuantumSummary: () => chain.getPostQuantumSummary(),
    getOldestHeight: () => chain.getOldestHeight(),
    listLatestBlocks: (count) => chain.listLatestBlocks(count),
    listBlocks: (query) => chain.listBlocks(query),
    getBlock: (idOrHeight) => chain.getBlock(idOrHeight),
    getBlockTransactions: (block) => chain.getBlockTransactions(block),
    listLatestTransactions: (count) => chain.listLatestTransactions(count),
    listTransactions: (query, kind, pool) => chain.listTransactions(query, kind, pool),
    getTransaction: (txid) => chain.getTransaction(txid),
    getHubQueue: (txid) => chain.getHubQueue(txid),
    getAddress: (address) => chain.getAddress(address),
    getAddressTransactions: (address, query) => chain.getAddressTransactions(address, query),
    listMempool: (page, pageSize) => chain.listMempool(page, pageSize),
    listReorgEvents: (query) => chain.listReorgEvents(query),
    getReorgSummary: () => chain.getReorgSummary(),
    getMempoolStats: () => chain.getMempoolStats(),
    getMempoolWaits: () => chain.getMempoolWaits(),
    getActivitySeries: () => chain.getActivitySeries(),
    getFees24h: () => chain.getFees24h(),
    getIronwoodInflow: () => chain.getIronwoodInflow(),
    getShieldingFlow: () => chain.getShieldingFlow(),
    getFeeDistribution: () => chain.getFeeDistribution(),
    getTxCounts: () => chain.getTxCounts(),
    getDailyPriceMap: () => chain.getDailyPriceMap(),
    getNetworkDaily: () => chain.getNetworkDaily(),
    getNoteTrees: () => chain.getNoteTrees(),
    getTransparentDays: () => chain.getTransparentDays(),
    getMinerShares: () => chain.getMinerShares(),
    getReorgWeeks: () => chain.getReorgWeeks(),
    getOrphanRate: () => chain.getOrphanRate(),
    getBlockArrival: () => chain.getBlockArrival(),
    getCoinAge: () => chain.getCoinAge(),
    getQuantumChainAnalytics: () => chain.getQuantumChainAnalytics(),
    getFeeConvention: () => chain.getFeeConvention(),
    getBlocksDaily: () => chain.getBlocksDaily(),
    getSupplyDays: () => chain.getSupplyDays(),
    getExchangeReserves: () => chain.getExchangeReserves(),
    getExchangeAddressHoldings: () => flows.getExchangeAddressHoldings(),
    getExchangeFlows: (windowDays) => flows.getExchangeFlows(windowDays),
    getOldCoinsSpent: (windowDays) => oldCoins.getOldCoinsSpent(windowDays),
    getLargestTransactions: (days, limit) => largest.getLargestTransactions(days, limit),
    getExchangeMovements: (windowDays, exchange, through) =>
      flows.getExchangeMovements(windowDays, exchange, through),
    getMinersOverview: (window) => chain.getMinersOverview(window),
    getMinerSeries: (interval) => chain.getMinerSeries(interval),
    getMiningPoolBlocks: (id) => chain.getMiningPoolBlocks(id),
    getNsmOverview: () => chain.getNsmOverview(),
    getMonthlySeries: () => chain.getMonthlySeries(),
    getDailySeries: () => chain.getDailySeries(),
    getShieldingFlowDaily: () => chain.getShieldingFlowDaily(),
    getFeeKindsDaily: () => chain.getFeeKindsDaily(),
    getFeeTotals: () => chain.getFeeTotals(),
    getSupplySeries: () => chain.getSupplySeries(),
    getPoolUsageSeries: () => chain.getPoolUsageSeries(),
    getPoolMigrationSeries: () => chain.getPoolMigrationSeries(),
    getStats: () => chain.getStats(),
    getPriceSeries: () => chain.getPriceSeries(),
    getMarketSnapshot: () => chain.getMarketSnapshot(),
    getZipIndex: () => chain.getZipIndex(),
    getZnsName: (name) => chain.getZnsName(name),
    getHalvingSchedule: () => chain.getHalvingSchedule(),
    getMiningTerms: () => chain.getMiningTerms(),
    listRichList: (query) => chain.listRichList(query),
    getRichListSummary: () => chain.getRichListSummary(),
    readSocialPost: (kind, key) => chain.readSocialPost(kind, key),
    getPulseFrame: () => chain.getPulseFrame(),
    getPulsePending: () => chain.getPulsePending(),
    getPulseWindow: (fromSeconds, toSeconds) => chain.getPulseWindow(fromSeconds, toSeconds),
    getPulseRibbons: () => chain.getPulseRibbons(),
    getNetworkSummary: () => chain.getNetworkSummary(),
    getNetworkMap: () => chain.getNetworkMap(),
    getNetworkTopology: (scope) => chain.getNetworkTopology(scope),
    getNetworkHealth: () => chain.getNetworkHealth(),
    listNetworkNodes: (query, filters) => chain.listNetworkNodes(query, filters),
    getNetworkCrawls: () => chain.getNetworkCrawls(),
    getNetworkPeers: () => chain.getNetworkPeers(),
    getEnclaveAttestations: () => chain.getEnclaveAttestations(),
    getWalletServers: () => chain.getWalletServers(),
    getNetworkReleases: () => chain.getNetworkReleases(),
    getNodeHosting: () => chain.getNodeHosting(),
    getNodeCountries: () => chain.getNodeCountries(),
    getNodeSoftwareProfile: (client) => chain.getNodeSoftwareProfile(client),
    getBlockMarks: () => chain.getBlockMarks(),
    getPeerSoftware: () => chain.getPeerSoftware(),

    /**
     * `ChainInfo` is the one deliberately mixed value in the source, mixed here so it stays
     * visible.
     *
     * Measured: height, best block hash, tip timestamp, circulating supply.
     * Measured while the API's trackers are warm, `null` otherwise: `priceUsd` and
     * `priceChange24hPct` from the price poller, `txCount24h` and `fullyShieldedPct24h` from
     * the 24h block tracker.
     *
     * Those four always arrive as explicit keys, so the spread always overrides the fixture.
     * Falling back to a fixture is fine for a missing page and wrong for a missing number: an
     * unavailable price is information, and inventing one discards it.
     *
     * Height must be overridden: it drives confirmation counts and every relative timestamp.
     */
    async getChainInfo() {
      const [facts, fallback] = await Promise.all([
        chain.getChainFacts(),
        fixtureDataSource.getChainInfo(),
      ]);
      return { ...fallback, ...facts };
    },
  };
}

/**
 * Built once per process: the config comes from the environment, which does not change
 * between requests.
 */
const dataSource: ExplorerDataSource = build();

export function getDataSource(): ExplorerDataSource {
  return dataSource;
}

/**
 * The Data Cache window for the tip reads of edge-cached pages (the former ISR pages).
 *
 * The default source's tip reads carry 15 s, right for detail pages where confirmations are
 * measured against the tip. These pages have a live layer or print the block they were read at,
 * so a minute-old read costs a reader nothing and spares the API one read per render. Under
 * `force-dynamic` an explicit fetch window still uses the Data Cache, which answers the first read
 * after the window with the old entry, however old, and refreshes it behind: a warmer keeps these
 * pages requested. `freshness-config.test.ts` pins that these pages use this source.
 */
export const CACHED_DATA_SECONDS = 60;

const cachedDataSource: ExplorerDataSource = build(CACHED_DATA_SECONDS);

/** The data source for an edge-cached page whose figures are dated on the page. */
export function getCachedDataSource(): ExplorerDataSource {
  return cachedDataSource;
}
