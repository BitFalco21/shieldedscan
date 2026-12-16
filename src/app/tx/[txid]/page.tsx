import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { type HubQueueStatus, TXID_HEX, type ZcashTxCrossings } from "@/domain";
import { getDataSource } from "@/data";
import type { ExplorerDataSource } from "@/data/source";
import { SubjectUnavailable } from "@/components/SubjectUnavailable";
import { HubQueuedPage } from "@/features/transactions/HubQueuedPage";
import { TxDetailPage } from "@/features/transactions/TxDetailPage";
import { nowSeconds } from "@/lib/clock";
import { entityTitle } from "@/lib/entity-title";
import { usdAtDay } from "@/lib/format";
import { priceBasisLabel } from "@/lib/usd-then-now";
import { isTestnet } from "@/lib/network";
import { nullIfTransient, nullIfTransientOrUnmounted } from "@/lib/transient-upstream";
import { isHubLookupEnabled } from "@/lib/zero-indexer-hub";

/** The query the waiting page's own re-render carries (`HubQueueRefresh`). */
const WAITING_PARAM = "waiting";

interface TxPageProps {
  params: Promise<{ txid: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

/** Whether this render is the waiting page re-rendering itself, not a fresh visit. */
async function fromWaitingPage(searchParams: TxPageProps["searchParams"]): Promise<boolean> {
  return (await searchParams)?.[WAITING_PARAM] === "1";
}

export async function generateMetadata({ params, searchParams }: TxPageProps): Promise<Metadata> {
  const { txid } = await params;
  const title = entityTitle.tx(txid);
  // A hub's queue is a moment, not a page: never indexed, whatever a crawler gets past.
  const hub = await waiting(txid);
  // The same two cases the page renders the waiting panel for.
  const panel =
    (hub != null && hub.state !== "found") ||
    (hub === null && (await fromWaitingPage(searchParams)));
  return panel ? { title, robots: { index: false } } : { title };
}

/** The transaction, read once per request: the metadata and the page both ask. */
const readTransaction = cache((txid: string) =>
  nullIfTransient(() => getDataSource().getTransaction(txid)),
);

/**
 * What a zero-indexer hub says about a txid this explorer has no record of. `undefined` when there
 * is nothing to show: no hub is asked here, the transaction is here, the id is not a txid, or the
 * hub does not hold it. `null` when the answer could not be read: a transient failure, or an API
 * that does not mount `/chain/hub-queue` yet (older than this frontend); a malformed answer from a
 * mounted route still throws. `found` (the transaction arrived between our two reads) is passed
 * through so the page reads it again. Read once per request, like the transaction.
 */
const waiting = cache(async (txid: string): Promise<HubQueueStatus | null | undefined> => {
  if (!isHubLookupEnabled || !TXID_HEX.test(txid)) return undefined;
  if ((await readTransaction(txid)) !== undefined) return undefined;
  const hub = await nullIfTransientOrUnmounted(() => getDataSource().getHubQueue(txid));
  if (hub === null) return null;
  return hub.state === "queued" || hub.state === "published" || hub.state === "found"
    ? hub
    : undefined;
});

/** The panel's state when the hub could not be read on a waiting page's own re-render. */
function stillWaiting(txid: string): HubQueueStatus {
  return {
    txid,
    state: "unavailable",
    nextFlushHeight: null,
    blocksToFlush: null,
    tipHeight: null,
    checkedAt: nowSeconds(),
  };
}

/**
 * The transaction is the page's subject; the tip (confirmations), the swap lookup and the price
 * history are annotations that each say on their own when they did not load.
 */
export default async function Page({ params, searchParams }: TxPageProps) {
  const { txid } = await params;
  const data = getDataSource();
  // All at once: the chain facts and the swap lookup do not depend on whether the transaction
  // exists. A swap lookup for an absent transaction is simply discarded.
  const [first, chain, crossings, dailyUsd] = await Promise.all([
    readTransaction(txid),
    nullIfTransient(() => data.getChainInfo()),
    nullIfTransient(() => swapLegs(data, txid)),
    // No price history degrades to no dollar figures; the ZEC amounts stand alone.
    nullIfTransient(() => data.getDailyPriceMap()),
  ]);
  let tx = first;
  if (tx === undefined) {
    /*
     * Not here yet is not the same as not anywhere: a migration a zero-indexer hub holds for its
     * next batch is in no node's mempool. That renders as a page (200, unindexed) that waits for
     * the transaction; anything else stays a real 404. `found` means it arrived meanwhile. A read
     * that failed while the waiting page re-rendered itself keeps it waiting: an outage of ours or
     * the hub's must not turn a queued transaction into "does not exist".
     */
    const hub = await waiting(txid);
    const id = txid.toLowerCase();
    if (hub?.state === "found") {
      tx = await nullIfTransient(() => data.getTransaction(txid));
    } else if (hub) {
      return <HubQueuedPage txid={id} status={hub} />;
    } else if (hub === null && (await fromWaitingPage(searchParams))) {
      return <HubQueuedPage txid={id} status={stillWaiting(id)} />;
    }
  }
  if (tx === null) {
    return (
      <SubjectUnavailable
        breadcrumb={[{ label: "HOME", href: "/" }, { label: "TRANSACTION" }]}
        subject={txid}
        what="This transaction"
      />
    );
  }
  if (tx === undefined) notFound();
  // A pending transaction has no block time yet: it is valued as of now, at the current price.
  const now = nowSeconds();
  const at = tx.blockHeight === null ? now : tx.timestamp;
  return (
    <TxDetailPage
      tx={tx}
      tipHeight={chain?.height ?? null}
      priceUsd={usdAtDay(at, dailyUsd ?? {}, chain?.priceUsd ?? null, now)}
      usdNow={{ priceUsd: chain?.priceUsd ?? null, thenBasis: priceBasisLabel(at, now) }}
      crossings={crossings}
    />
  );
}

const NONE: ZcashTxCrossings = { transfers: [], total: 0 };

/**
 * The crossings this transaction is the Zcash leg of. Testnet has no venues and its API
 * mounts no cross-chain routes, so it is not asked. A malformed id is not asked either: the
 * route answers it with a 400, which is not transient, and the page must render its designed
 * not-found rather than an error.
 */
async function swapLegs(data: ExplorerDataSource, txid: string): Promise<ZcashTxCrossings> {
  if (isTestnet || !/^[0-9a-f]{64}$/i.test(txid)) return NONE;
  return data.listCrossChainTransfersForZcashTx(txid);
}
