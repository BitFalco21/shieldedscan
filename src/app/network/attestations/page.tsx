import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataUnavailable } from "@/components/DataUnavailable";
import { getCachedDataSource } from "@/data";
import { AttestationsPage } from "@/features/network/attestations/AttestationsPage";
import { isTestnet } from "@/lib/network";
import { isHubLookupEnabled } from "@/lib/zero-indexer-hub";
import { nullIfTransient } from "@/lib/transient-upstream";
import { networkShareMetadata } from "@/features/network/net-share";
import { readNetworkShell } from "../shell-data";
import { NetworkTabPage } from "../NetworkTabPage";

/**
 * Rendered on request, never at build, and never from the fetch Data Cache: the card is a verdict
 * about a live enclave. The edge cache shares a render for 30 seconds with no stale window
 * (`lib/edge-cache.ts`), and the card re-judges staleness against the reader's clock after mount.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Hub enclave attestations",
  description:
    "Whether the zero-indexer hub answers from a real AWS Nitro enclave, checked by this explorer every ten minutes: the signed evidence, our TLS connection, and its measurement over time.",
  ...networkShareMetadata("attestations"),
};

export default async function Page() {
  // Mainnet, and only where this site asks the hub (`isHubLookupEnabled` is false on testnet too).
  if (isTestnet || !isHubLookupEnabled) notFound();
  const data = getCachedDataSource();
  const [shell, report] = await Promise.all([
    readNetworkShell(data),
    nullIfTransient(() => data.getEnclaveAttestations()),
  ]);
  return (
    <NetworkTabPage shell={shell} tab="attestations">
      {() =>
        report === null ? (
          <DataUnavailable what="The attestation record" />
        ) : (
          <AttestationsPage report={report} />
        )
      }
    </NetworkTabPage>
  );
}
