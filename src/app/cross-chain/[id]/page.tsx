import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDataSource } from "@/data";
import { CrossChainDetailPage } from "@/features/crosschain/CrossChainDetailPage";
import { nullIfTransient } from "@/lib/transient-upstream";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  return { title: `Transfer ${id}` };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = getDataSource();
  const transfer = await data.getCrossChainTransfer(id);
  if (!transfer) notFound();
  // Alongside the transaction lookup: today's price lets the Zcash leg's swap figure flip to
  // today's value. A failed read only withholds that toggle.
  const [zcashTx, chain] = await Promise.all([
    transfer.zcashTxid === null ? null : data.getTransaction(transfer.zcashTxid),
    nullIfTransient(() => data.getChainInfo()),
  ]);
  const zcashTxHref = transfer.zcashTxid !== null && zcashTx ? `/tx/${transfer.zcashTxid}` : null;
  return (
    <CrossChainDetailPage
      transfer={transfer}
      zcashTxHref={zcashTxHref}
      nowPriceUsd={chain?.priceUsd ?? null}
    />
  );
}
