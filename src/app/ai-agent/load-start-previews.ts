import { getCachedDataSource, type ExplorerDataSource } from "@/data";
import { loadChartData } from "@/app/_shared/load-chart-data";
import {
  chartPreviewOf,
  exchangesPreview,
  halvingPricesPreview,
  largestPreview,
  miningPoolsPreview,
  PREVIEW_ROWS,
  shieldedPreview,
  type StartPreviews,
} from "@/features/agent/start-previews";
import { START_WINDOW_DAYS } from "@/features/agent/start-questions";
import { chartPreview } from "@/features/charts/chart-preview";
import { chartTable } from "@/features/charts/chart-table";
import { nowSeconds } from "@/lib/clock";
import { optionalRead } from "@/lib/optional-read";
import { isTransientUpstream } from "@/lib/transient-upstream";

/** The console is the page and the previews only decorate it: none may delay or fail it. */
const PATIENCE_MS = 2_500;

/** Null when the read fails or is slow. A failure that is not an outage is version skew: logged. */
const promptly = <T>(read: () => Promise<T>) =>
  optionalRead(
    () =>
      read().catch((error: unknown) => {
        if (!isTransientUpstream(error)) console.error("start card preview:", error);
        throw error;
      }),
    PATIENCE_MS,
  );

async function poolBalances(data: ExplorerDataSource) {
  const series = await loadChartData(data, ["pool-balances"]);
  const first = chartTable("pool-balances", series, "all")?.timestamps[0];
  return chartPreviewOf(
    chartPreview("pool-balances", series, nowSeconds()).thumb,
    first === undefined ? null : String(new Date(first * 1000).getUTCFullYear()),
  );
}

/** Every start card's live figures, each read on its own: one that fails costs only its own card. */
export async function loadStartPreviews(
  data: ExplorerDataSource = getCachedDataSource(),
): Promise<StartPreviews> {
  const [holdings, chart, supply, largest, miners, schedule, prices] = await Promise.all([
    promptly(() => data.getExchangeAddressHoldings()),
    promptly(() => poolBalances(data)),
    promptly(() => data.getSupplyBreakdown()),
    promptly(() => data.getLargestTransactions(START_WINDOW_DAYS, PREVIEW_ROWS)),
    promptly(() => data.getMinersOverview(`${START_WINDOW_DAYS}d`)),
    promptly(() => data.getHalvingSchedule()),
    promptly(() => data.getDailyPriceMap()),
  ]);
  return {
    exchanges: exchangesPreview(holdings),
    "pool-balances": chart,
    "shielded-now": shieldedPreview(supply),
    largest: largestPreview(largest),
    "mining-pools": miningPoolsPreview(miners),
    "halving-prices": halvingPricesPreview(schedule, prices),
  };
}
