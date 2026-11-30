import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  exchangeFlowWindowDays,
  parseExchangeFlowWindow,
  type ExchangeFlowWindowId,
} from "@/domain";
import { getDataSource } from "@/data";
import { AwakeningsPage } from "@/features/awakenings/AwakeningsPage";
import { isTestnet } from "@/lib/network";
import { isTransientUpstream } from "@/lib/transient-upstream";

// Never served from Next's fetch Data Cache: on a dynamic render a stale entry is returned and
// refreshed behind the response. The adapter holds its own one-minute memo instead.
export const fetchCache = "force-no-store";

export const metadata: Metadata = {
  title: "Revived Supply",
  description:
    "Transparent ZEC spent at least a year after it was created, by how old it was, and how much has sat unspent for a year or more.",
};

/** No `loading.tsx` above this route (rule 15). Coin age is mainnet's, so the page is absent on testnet. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ window?: string }>;
}) {
  if (isTestnet) notFound();
  const range = parseExchangeFlowWindow((await searchParams).window);
  // The default is left out of the URL, so the plain page shares one address.
  const href = (w: ExchangeFlowWindowId) =>
    w === "30d" ? "/revived-supply" : `/revived-supply?window=${w}`;
  let spent = null;
  try {
    spent = await getDataSource().getOldCoinsSpent(exchangeFlowWindowDays(range));
  } catch (error) {
    // An outage keeps the page and its controls and says so; a wrong shape is loud.
    if (!isTransientUpstream(error)) throw error;
  }
  return <AwakeningsPage spent={spent} range={range} href={href} />;
}
