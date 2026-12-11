import type { HubQueueStatus } from "@/domain";
import { FactGrid } from "@/components/FactGrid";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { formatCount } from "@/lib/format";
import { HubQueueRefresh } from "./HubQueueRefresh";

export interface HubQueuedPageProps {
  txid: string;
  /**
   * The hub's answer: `queued`, `published`, or `unavailable` when it could not be read while this
   * page was already waiting.
   */
  status: HubQueueStatus;
}

/**
 * A transaction a zero-indexer hub holds for its next batch, or has just published: real, but in
 * no node's mempool yet, so there is no block, time or fee to show. The page refreshes itself
 * until the transaction reaches this explorer, then the same URL renders it.
 */
export function HubQueuedPage({ txid, status }: HubQueuedPageProps) {
  const queued = status.state === "queued";
  const lost = status.state === "unavailable";
  return (
    <>
      <PageHeader
        breadcrumb={[{ label: "HOME", href: "/" }, { label: "TRANSACTION" }]}
        titleVariant="identifier"
        title={txid}
      />
      <Panel
        title={
          queued
            ? "Queued for batched publication"
            : lost
              ? "Waiting for batched publication"
              : "Published, on its way here"
        }
        className="mt-3"
      >
        <p className="max-w-2xl text-sm text-ink-dim" data-hub-queue={status.state}>
          {queued
            ? "A zero-indexer hub holds this transaction until its next batch. It is in no node’s mempool yet, so there is no block, time or fee to show."
            : lost
              ? "This transaction was waiting at a zero-indexer hub, which could not be asked just now. It is not on this explorer yet."
              : "The zero-indexer hub has published this transaction. It has not reached this explorer’s node yet."}
        </p>
        {queued && status.nextFlushHeight !== null && status.blocksToFlush !== null ? (
          <FactGrid
            className="mt-4 grid gap-3 sm:grid-cols-2"
            facts={[
              {
                label: "NEXT BATCH",
                value: `block ~${formatCount(status.nextFlushHeight)}`,
                hint: "An estimate: the hub publishes at multiples of 60 blocks by its own tip, after a short holdoff.",
              },
              {
                label: "BLOCKS TO GO",
                value: `~${formatCount(status.blocksToFlush)}`,
              },
            ]}
          />
        ) : null}
        <HubQueueRefresh txid={txid} shown={status.state} />
      </Panel>
    </>
  );
}
