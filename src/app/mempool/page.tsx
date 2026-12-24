import type { Metadata } from "next";
import { getDataSource } from "@/data";
import { nowSeconds } from "@/lib/clock";
import { mempoolWaitLine } from "@/domain";
import { MempoolPage } from "@/features/mempool/MempoolPage";
import { isTestnet } from "@/lib/network";
import { optionalRead } from "@/lib/optional-read";
import { parsePage } from "@/lib/parse-page";

// Tip-sensitive: skip Next's fetch Data Cache (ARCHITECTURE.md, "Caching and freshness").
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Mempool",
  description: "Unconfirmed Zcash transactions waiting to be mined.",
};

/** How long the waits line may hold the page back; past it the line is left out of this view. */
const WAITS_BUDGET_MS = 1_000;

export default async function Page({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { page: raw } = await searchParams;
  const page = parsePage(raw);
  const data = getDataSource();
  const [stats, { items: entries, totalPages, tooWide }, waits] = await Promise.all([
    data.getMempoolStats(),
    data.listMempool(page, 10),
    // Recorded on mainnet only.
    isTestnet ? null : optionalRead(() => data.getMempoolWaits(), WAITS_BUDGET_MS),
  ]);
  const now = nowSeconds();
  // Wall clock, not the chain tip: "seen 40s ago" measures the node's arrival clock, and
  // the tip is routinely a minute stale — against it every fresh entry would read "0s".
  return (
    <MempoolPage
      entries={entries}
      stats={stats}
      waitLine={waits && mempoolWaitLine(waits, now)}
      now={now}
      page={Math.min(page, totalPages)}
      totalPages={totalPages}
      tooWide={tooWide}
    />
  );
}
