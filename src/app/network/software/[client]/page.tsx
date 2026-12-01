import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { nodeSoftwareBySlug } from "@/domain";
import { getCachedDataSource } from "@/data";
import { ClientSoftwarePage } from "@/features/network/software/ClientSoftwarePage";
import { networkShareMetadata } from "@/features/network/net-share";
import { isTestnet } from "@/lib/network";
import { nullIfTransientOrUnmounted } from "@/lib/transient-upstream";

/**
 * One node implementation's page: `/network/software/zakura`, `/zebra`, `/zcashd`. Rendered on
 * request, never at build, so a deploy cannot depend on the API; the edge cache
 * (`lib/edge-cache.ts`) shares one render among readers. Every section prints the block or the
 * crawl instant it was read at, so a cached copy is visibly dated.
 *
 * Each read degrades on its own: the crawl record, the block marks and our node's peers are three
 * reads, and a failed one costs only its sections. An unknown segment is a 404.
 */
export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ client: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const software = nodeSoftwareBySlug((await params).client);
  if (software === null) return {};
  return {
    title: `${software.client} nodes`,
    description: `How many of the Zcash network's listening nodes run ${software.client}, which releases, the share of last week's blocks built on it, and who hosts them.`,
    ...networkShareMetadata(software.client),
  };
}

export default async function Page({ params }: PageProps) {
  const software = nodeSoftwareBySlug((await params).client);
  if (isTestnet || software === null) notFound();
  const data = getCachedDataSource();
  const [profile, marks, peers] = await Promise.all([
    nullIfTransientOrUnmounted(() => data.getNodeSoftwareProfile(software.client)),
    nullIfTransientOrUnmounted(() => data.getBlockMarks()),
    nullIfTransientOrUnmounted(() => data.getPeerSoftware()),
  ]);
  return <ClientSoftwarePage software={software} profile={profile} marks={marks} peers={peers} />;
}
