import type { ExplorerDataSource } from "@/data/source";
import { nowSeconds } from "@/lib/clock";
import { nullIfTransient, nullIfTransientOrUnmounted } from "@/lib/transient-upstream";
import { chartData, type ChartData } from "@/features/charts/chart-data";
import type { ChartSlug } from "@/features/charts/catalog";

/** Which series each chart needs — the loader fetches only these for a detail page. */
const NEEDS: Record<ChartSlug, (keyof ChartData)[]> = {
  "transactions-by-kind": ["months", "days"],
  "pool-balances": ["months", "days"],
  "pool-usage": ["poolUsage"],
  "pool-migrations": ["poolMigrations"],
  "shielding-flow": ["flow", "flowDays"],
  "median-fee": ["fees", "feesDaily"],
  "shielded-supply": ["supply"],
  "ironwood-balance": ["ironwood"],
  "orchard-migration": ["ironwood"],
  price: ["prices"],
  difficulty: ["network"],
  "block-size": ["network"],
  "fee-totals": ["feeTotals"],
  "crosschain-volume": ["crosschainVolume"],
  "privacy-share": ["months", "days"],
  "anonymity-set": ["noteTrees"],
  "notes-added": ["noteTrees"],
  "blocks-per-day": ["blocksDaily"],
  "transparent-activity": ["transparentDays"],
  "upgrade-readiness": ["releases"],
  "miner-concentration": ["minerShares"],
  reorgs: ["reorgWeeks"],
  "orphan-rate": ["orphanRate"],
  "block-arrival-age": ["blockArrival"],
  "node-releases": ["releases"],
  "node-hosting": ["hosting"],
  "node-countries": ["countries"],
  "transparent-coin-age": ["coinAge"],
  "inflow-by-chain": ["chainInflow"],
  "outflow-by-chain": ["chainOutflow"],
  "volume-by-venue": ["venueMonths"],
  "shielded-capable-swaps": ["inflowKinds"],
  "shielded-share": ["supplyDays"],
  "supply-issuance": ["supply", "halving", "supplyNow"],
  "pools-to-majority": ["minerMonths"],
  "shielded-capable-by-chain": ["destinationWindows"],
  "issuance-vs-nsm": ["nsm"],
  "exchange-reserves": ["exchangeReserves"],
  "fee-convention": ["feeConvention"],
};

/**
 * `data` narrowed to the series `slug` draws, every other member null. A detail page loads its
 * related charts' series for their cards; handing all of them to the client chart would
 * serialise every one into the page for nothing.
 */
export function chartDataFor(slug: ChartSlug, data: ChartData): ChartData {
  const pick = <K extends keyof ChartData>(key: K) => ({ [key]: data[key] }) as Pick<ChartData, K>;
  return chartData(Object.assign({ asOf: data.asOf }, ...NEEDS[slug].map(pick)));
}

/**
 * Load the series a set of charts needs, each guarded independently.
 *
 * The /analytics rule applies here per chart rather than per page: a transient failure
 * yields null and that chart renders "unavailable" while its neighbours stay real; a shape
 * error still throws, so the version-skew tripwire keeps failing builds instead of hiding
 * a missing API deploy behind a wall of unavailable panels.
 */
export async function loadChartData(
  data: ExplorerDataSource,
  slugs: readonly ChartSlug[],
): Promise<ChartData> {
  const wanted = new Set(slugs.flatMap((s) => NEEDS[s]));
  const guard = nullIfTransient;
  const [
    months,
    flow,
    fees,
    supply,
    poolUsage,
    poolMigrations,
    ironwood,
    network,
    prices,
    days,
    flowDays,
    feesDaily,
    feeTotals,
    crosschainVolume,
    noteTrees,
    transparentDays,
    minerShares,
    reorgWeeks,
    orphanRate,
    blockArrival,
    hosting,
    countries,
    coinAge,
    chainInflow,
    chainOutflow,
    venueMonths,
    inflowKinds,
    supplyDays,
    blocksDaily,
    releases,
    halving,
    supplyNow,
    minerMonths,
    destinationWindows,
    nsm,
    exchangeReserves,
    feeConvention,
  ] = await Promise.all([
    wanted.has("months") ? guard(() => data.getMonthlySeries()) : null,
    wanted.has("flow") ? guard(() => data.getShieldingFlow()) : null,
    wanted.has("fees") ? guard(() => data.getFeeDistribution()) : null,
    wanted.has("supply") ? guard(() => data.getSupplySeries()) : null,
    wanted.has("poolUsage") ? guard(() => data.getPoolUsageSeries()) : null,
    wanted.has("poolMigrations") ? guard(() => data.getPoolMigrationSeries()) : null,
    wanted.has("ironwood") ? guard(() => data.getIronwoodInflow()) : null,
    wanted.has("network") ? guard(() => data.getNetworkDaily()) : null,
    wanted.has("prices") ? guard(() => data.getDailyPriceMap()) : null,
    wanted.has("days") ? guard(() => data.getDailySeries()) : null,
    wanted.has("flowDays") ? guard(() => data.getShieldingFlowDaily()) : null,
    wanted.has("feesDaily") ? guard(() => data.getFeeKindsDaily()) : null,
    wanted.has("feeTotals") ? guard(() => data.getFeeTotals()) : null,
    wanted.has("crosschainVolume") ? guard(() => data.getCrossChainVolumeSeries()) : null,
    wanted.has("noteTrees") ? guard(() => data.getNoteTrees()) : null,
    wanted.has("transparentDays") ? guard(() => data.getTransparentDays()) : null,
    wanted.has("minerShares") ? guard(() => data.getMinerShares()) : null,
    wanted.has("reorgWeeks") ? guard(() => data.getReorgWeeks()) : null,
    wanted.has("orphanRate") ? guard(() => data.getOrphanRate()) : null,
    wanted.has("blockArrival") ? guard(() => data.getBlockArrival()) : null,
    wanted.has("hosting") ? guard(() => data.getNodeHosting()) : null,
    // A newer route: an API that does not mount it yet costs this chart, never the page.
    wanted.has("countries") ? nullIfTransientOrUnmounted(() => data.getNodeCountries()) : null,
    wanted.has("coinAge") ? guard(() => data.getCoinAge()) : null,
    wanted.has("chainInflow") ? guard(() => data.getChainInflow()) : null,
    wanted.has("chainOutflow") ? guard(() => data.getChainOutflow()) : null,
    wanted.has("venueMonths") ? guard(() => data.getVenueMonths()) : null,
    wanted.has("inflowKinds") ? guard(() => data.getInflowKinds()) : null,
    wanted.has("supplyDays") ? guard(() => data.getSupplyDays()) : null,
    wanted.has("blocksDaily") ? guard(() => data.getBlocksDaily()) : null,
    wanted.has("releases") ? guard(() => data.getNetworkReleases()) : null,
    wanted.has("halving") ? guard(() => data.getHalvingSchedule()) : null,
    wanted.has("supplyNow") ? guard(() => data.getSupplyBreakdown()) : null,
    wanted.has("minerMonths") ? guard(() => data.getMinerSeries("month")) : null,
    wanted.has("destinationWindows") ? guard(() => data.getDestinationWindows()) : null,
    wanted.has("nsm") ? guard(() => data.getNsmOverview()) : null,
    wanted.has("exchangeReserves") ? guard(() => data.getExchangeReserves()) : null,
    // A newer route: an API that does not mount it yet costs this chart, never the page.
    wanted.has("feeConvention") ? nullIfTransientOrUnmounted(() => data.getFeeConvention()) : null,
  ]);
  return {
    months,
    flow,
    fees,
    supply,
    poolUsage,
    poolMigrations,
    ironwood,
    network,
    prices,
    days,
    flowDays,
    feesDaily,
    feeTotals,
    crosschainVolume,
    noteTrees,
    transparentDays,
    minerShares,
    reorgWeeks,
    orphanRate,
    blockArrival,
    hosting,
    countries,
    coinAge,
    chainInflow,
    chainOutflow,
    venueMonths,
    inflowKinds,
    supplyDays,
    blocksDaily,
    releases,
    halving,
    supplyNow,
    minerMonths,
    destinationWindows,
    nsm,
    exchangeReserves,
    feeConvention,
    asOf: nowSeconds(),
  };
}
