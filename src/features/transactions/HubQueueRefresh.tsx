"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { HubQueueState } from "@/domain";
import { type HubPollResponse, hubPollStep } from "@/lib/hub-poll";
import { useHydrated } from "@/lib/use-hydrated";

/** One poll every 15 s; the API holds each hub answer about that long. */
export const HUB_REFRESH_MS = 15_000;
/** A batch is ~25 minutes; past an hour of waiting, stop and let the reader reload. */
export const HUB_REFRESH_MAX = 240;

export interface HubQueueRefreshProps {
  txid: string;
  /** The state this page is showing, so a poll saying the same thing changes nothing. */
  shown: HubQueueState;
}

/** One poll of this origin's `/api/hub-queue`; null for a failed or unreadable answer. */
async function poll(txid: string): Promise<HubQueueState | null> {
  try {
    const res = await fetch(`/api/hub-queue?txid=${encodeURIComponent(txid)}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<HubPollResponse>;
    return body.txid === txid && typeof body.state === "string" ? body.state : null;
  } catch {
    return null;
  }
}

/**
 * Watches a transaction waiting at a hub and re-renders the page only when what it should show
 * has changed (`hubPollStep`): here at last, just published, or gone after several `unknown`s.
 * A failed poll or an unavailable hub keeps the panel and keeps waiting. Paused while the tab is
 * hidden, and bounded, so a forgotten tab stops asking. Without JavaScript the page stays as it
 * was rendered.
 */
export function HubQueueRefresh({ txid, shown }: HubQueueRefreshProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    let count = 0;
    let unknownStreak = 0;
    let busy = false;
    const timer = setInterval(() => {
      if (document.hidden || busy) return;
      count += 1;
      if (count >= HUB_REFRESH_MAX) {
        clearInterval(timer);
        setStopped(true);
      }
      busy = true;
      void poll(txid)
        .then((answer) => {
          const step = hubPollStep(shown, answer, unknownStreak);
          unknownStreak = step.unknownStreak;
          if (!step.reload) return;
          // The marker tells the server this is a waiting page re-rendering, so a hub read that
          // fails then keeps the panel instead of a 404. `found` goes to the plain URL.
          const target = answer === "found" ? `/tx/${txid}` : `/tx/${txid}?waiting=1`;
          if (window.location.pathname + window.location.search === target) router.refresh();
          else router.replace(target, { scroll: false });
        })
        .finally(() => {
          busy = false;
        });
    }, HUB_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router, txid, shown]);

  // Said only once the checking runs: a reader without JavaScript gets a page that stays put.
  return (
    <p className="mt-4 text-xs text-ink-faint" aria-live="polite">
      {!hydrated
        ? "Reload to check again."
        : stopped
          ? "Stopped checking. Reload to check again."
          : "This page checks again every 15 seconds."}
    </p>
  );
}
