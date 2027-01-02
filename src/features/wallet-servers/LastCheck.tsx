"use client";

import { WALLET_CHECK_STALE_SECONDS } from "@/domain/wallet-servers";
import { formatUtc, timeAgo } from "@/lib/format";
import { useDisplayNow } from "@/lib/use-display-now";

export interface LastCheckProps {
  finishedAt: number;
  /** When the page was made: its copy may be older than the reader's clock. */
  asOf: number;
}

/** When the results are from, by the reader's own clock, and said loudly once they are old. */
export function LastCheck({ finishedAt, asOf }: LastCheckProps) {
  const now = useDisplayNow(asOf);
  const old = now - finishedAt > WALLET_CHECK_STALE_SECONDS;
  return (
    <span data-check-age={old ? "old" : "current"}>
      <time
        dateTime={new Date(finishedAt * 1000).toISOString()}
        className="whitespace-nowrap text-ink-bright"
      >
        {formatUtc(finishedAt)}
      </time>{" "}
      <span className={`whitespace-nowrap ${old ? "text-warn" : "text-ink-dim"}`}>
        {old ? `old results, ${timeAgo(finishedAt, now)}` : timeAgo(finishedAt, now)}
      </span>
    </span>
  );
}
