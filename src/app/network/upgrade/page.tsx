import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataUnavailable } from "@/components/DataUnavailable";
import { getCachedDataSource } from "@/data";
import { UpgradePage } from "@/features/network/upgrade/UpgradePage";
import { isTestnet } from "@/lib/network";
import { readNetworkShell } from "../shell-data";
import { NetworkTabPage } from "../NetworkTabPage";
import { nullIfTransient } from "@/lib/transient-upstream";
import { networkShareMetadata } from "@/features/network/net-share";
import { CURRENT_UPGRADE } from "@/domain";

/**
 * Rendered on request, never at build, so a deploy cannot depend on the API; the edge cache
 * (`lib/edge-cache.ts`) shares one render among readers. See the map route for why a cached copy is
 * safe.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: `${CURRENT_UPGRADE.name} readiness`,
  description: `How many of the Zcash network's answering nodes run a release that can activate ${CURRENT_UPGRADE.name} on mainnet, which protocol versions they declare, and which have fallen behind the tip, day by day.`,
  ...networkShareMetadata(`${CURRENT_UPGRADE.name} readiness`),
};

export default async function Page() {
  if (isTestnet) notFound();
  const data = getCachedDataSource();
  const [shell, releases] = await Promise.all([
    readNetworkShell(data),
    nullIfTransient(() => data.getNetworkReleases()),
  ]);
  return (
    <NetworkTabPage shell={shell} tab="upgrade">
      {() =>
        releases === null ? (
          <DataUnavailable what="The release record" />
        ) : (
          <UpgradePage releases={releases} />
        )
      }
    </NetworkTabPage>
  );
}
