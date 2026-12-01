import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDataSource } from "@/data";
import { chartRangeDays, parseChartRange } from "@/domain";
import { isTestnet } from "@/lib/network";
import { CrossChainTokensPage } from "@/features/crosschain/CrossChainTokensPage";

// Never served from Next’s fetch Data Cache, as on the protocols tab: the adapter holds its own
// one-minute memo, which no segment config can veto and which cannot outlive an idle period.
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Cross-Chain Tokens",
  description:
    "Which tokens ZEC is swapped for and from across public swap protocols — stablecoins, native coins and other tokens, per chain.",
};

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  // A second testnet guard, as on `flows/page.tsx`: the layout's guard does not stop a
  // build-time prerender from running this body.
  if (isTestnet) notFound();
  // Parsed, not trusted: the range set is closed, so an unknown `?range=` means ALL.
  const range = parseChartRange((await searchParams).range);
  const summary = await getDataSource().getCrossChainTokens(chartRangeDays(range));
  return <CrossChainTokensPage summary={summary} range={range} />;
}
