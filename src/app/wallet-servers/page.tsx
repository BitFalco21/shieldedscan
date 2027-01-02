import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getCachedDataSource } from "@/data";
import { WalletServersPage } from "@/features/wallet-servers/WalletServersPage";
import { isTestnet } from "@/lib/network";
import { nullIfTransientOrUnmounted } from "@/lib/transient-upstream";

/**
 * Rendered on request and never from the fetch Data Cache: the page says how old a check is, and a
 * replayed copy would carry an old clock. The edge cache shares a render for a minute.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Zcash wallet servers",
  description:
    "Do public Zcash light wallet servers send every shielded transaction? Checked every hour against our own node, with each fault, and a way to repeat the check yourself.",
};

/** Mainnet only. The route can 404, so no `loading.tsx` may sit above it. */
export default async function Page() {
  if (isTestnet) notFound();
  const data = getCachedDataSource();
  return (
    <WalletServersPage report={await nullIfTransientOrUnmounted(() => data.getWalletServers())} />
  );
}
