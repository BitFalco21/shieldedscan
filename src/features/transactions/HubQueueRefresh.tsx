"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useHydrated } from "@/lib/use-hydrated";

/** One server render every 15 s; the API holds each hub answer about that long. */
export const HUB_REFRESH_MS = 15_000;
/** A batch is ~25 minutes; past an hour of waiting, stop and let the reader reload. */
export const HUB_REFRESH_MAX = 240;

/**
 * Re-renders the page while a transaction waits at a hub, so the same URL shows the transaction
 * once it lands. Paused while the tab is hidden, and bounded, so a forgotten tab stops asking.
 * Without JavaScript the page simply stays as it was rendered.
 */
export function HubQueueRefresh() {
  const router = useRouter();
  const hydrated = useHydrated();
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    let count = 0;
    const timer = setInterval(() => {
      if (document.hidden) return;
      count += 1;
      router.refresh();
      if (count >= HUB_REFRESH_MAX) {
        clearInterval(timer);
        setStopped(true);
      }
    }, HUB_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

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
