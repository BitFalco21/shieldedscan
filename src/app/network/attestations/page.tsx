import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DataUnavailable } from "@/components/DataUnavailable";
import { getCachedDataSource } from "@/data";
import { AttestationsPage } from "@/features/network/attestations/AttestationsPage";
import { isTestnet } from "@/lib/network";
import { nullIfTransient } from "@/lib/transient-upstream";
import { networkShareMetadata } from "@/features/network/net-share";
import { readNetworkShell } from "../shell-data";
import { NetworkTabPage } from "../NetworkTabPage";

/**
 * Rendered on request, never at build, so a deploy cannot depend on the API; the edge cache
 * (`lib/edge-cache.ts`) shares one render among readers. The card states when the hub was last
 * checked and reads stale past half an hour, so a cached copy cannot pass an old check off as new.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Hub enclave attestations",
  description:
    "Whether the zero-indexer hub answers from a real AWS Nitro enclave, checked by this explorer every ten minutes: the signed evidence, our TLS connection, and its measurement over time.",
  ...networkShareMetadata("attestations"),
};

export default async function Page() {
  if (isTestnet) notFound();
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
