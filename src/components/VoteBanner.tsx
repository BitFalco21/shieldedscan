"use client";

import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { isTestnet } from "@/lib/network";

/** When the Q4 2026 coinholder vote closes, read off the vote itself: 29 Dec 2026, 20:00 UTC. */
export const VOTE_CLOSES_MS = 1_798_574_400_000;
export const VOTE_URL =
  "https://forum.zcashcommunity.com/t/q4-2026-coinholder-directed-retroactive-grant-program-cdrgp-review-period/59298";

const emptySubscribe = () => () => {};

/**
 * A one-line notice that the coinholder vote is open, above the nav on mainnet, until it closes.
 *
 * The server always renders it, so hydration never disagrees with cached HTML; the reader's clock
 * then hides it once the vote has closed, since a prerendered page can outlive the deadline in a
 * cache. Removed from the code after the vote. Neutral ink and no glow: it is information, not a
 * warning (amber belongs to the testnet strip).
 */
export function VoteBanner() {
  const open = useSyncExternalStore(
    emptySubscribe,
    () => Date.now() < VOTE_CLOSES_MS,
    () => true,
  );
  // Zeno's console fills the window below the nav; a line above the nav would make it scroll.
  const pathname = usePathname();
  if (isTestnet || !open || pathname === "/ai-agent") return null;
  return (
    <div className="border-b border-edge-faint bg-panel px-6 py-2 text-center text-xs">
      <span className="text-ink-dim">Coinholder voting is open until 29 Dec, 20:00 UTC. </span>
      <a
        href={VOTE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="whitespace-nowrap text-green underline underline-offset-2 hover:text-ink-bright"
      >
        see the proposals ↗
      </a>
    </div>
  );
}
