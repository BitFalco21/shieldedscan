import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCachedDataSource } from "@/data";
import { ironwoodShareSeries, quantumSupply } from "@/domain";
import { QuantumPage } from "@/features/quantum/QuantumPage";
import { nowSeconds } from "@/lib/clock";
import { isTestnet, network } from "@/lib/network";
import { pageShareMetadata } from "@/lib/share-card";
import { nullIfTransient, nullIfTransientOrUnmounted } from "@/lib/transient-upstream";

/**
 * Rendered on request, never at build, so a deploy cannot depend on the API; the edge cache
 * (`lib/edge-cache.ts`) shares one render among readers. The plan is committed text; the live
 * figures print the block they were read at, and the chart is daily closes, so a cached copy is
 * visibly dated rather than silently stale.
 */
export const dynamic = "force-dynamic";

const TITLE = "Zcash quantum readiness";
const DESCRIPTION =
  "What Zcash has built for a quantum future, what is still exposed, and the main planned steps, each with its source — with the ZEC held in quantum-recoverable Ironwood notes, live.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  ...pageShareMetadata(TITLE, DESCRIPTION),
};

/**
 * `/quantum`. Mainnet-only: the figures are mainnet's pools, and the plan is about mainnet. The
 * route can 404, so no `loading.tsx` may sit above it.
 */
export default async function Page() {
  if (isTestnet) notFound();

  const data = getCachedDataSource();
  // Both reads are optional to the page: the plan and the exposures are static and sourced, so a
  // slow upstream costs the figures ("unavailable") and never the page. A shape error still throws.
  const [supply, days, postQuantum] = await Promise.all([
    nullIfTransient(() => data.getSupplyBreakdown()),
    nullIfTransient(() => data.getSupplyDays()),
    // A 404 is an API from before the route: the card says "unavailable" until it ships.
    nullIfTransientOrUnmounted(() => data.getPostQuantumSummary()),
  ]);

  return (
    <QuantumPage
      supply={supply === null ? null : quantumSupply(supply, network)}
      shareSeries={days === null ? null : ironwoodShareSeries(days, nowSeconds())}
      postQuantum={postQuantum}
    />
  );
}
