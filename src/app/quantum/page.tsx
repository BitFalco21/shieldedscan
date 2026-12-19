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
  "How much transparent ZEC sits at addresses whose public key is already on chain, the ZEC in post-quantum coins since NU8 and what a post-quantum spend costs, with what Zcash has built for a quantum future and the main planned steps.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  // The page's own card: the key-on-chain share at its block, from `/quantum/card`.
  ...pageShareMetadata(TITLE, DESCRIPTION, {
    url: "/quantum/card",
    alt: "Zcash quantum readiness: the share of transparent ZEC whose public key is on chain",
  }),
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
  const [supply, days, postQuantum, chain] = await Promise.all([
    nullIfTransient(() => data.getSupplyBreakdown()),
    nullIfTransient(() => data.getSupplyDays()),
    // A 404 is an API from before the route: the card says "unavailable" until it ships.
    nullIfTransientOrUnmounted(() => data.getPostQuantumSummary()),
    nullIfTransientOrUnmounted(() => data.getQuantumChainAnalytics()),
  ]);

  return (
    <QuantumPage
      supply={supply === null ? null : quantumSupply(supply, network)}
      shareSeries={days === null ? null : ironwoodShareSeries(days, nowSeconds())}
      postQuantum={postQuantum}
      chain={chain}
    />
  );
}
