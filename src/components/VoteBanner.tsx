"use client";

import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { isTestnet } from "@/lib/network";
import { useHydrated } from "@/lib/use-hydrated";

/** When the Q4 2026 coinholder vote closes, read off the vote itself: 29 Dec 2026, 20:00 UTC. */
export const VOTE_CLOSES_MS = 1_798_574_400_000;
/** This site's own application in the vote. */
export const PROPOSAL_URL =
  "https://forum.zcashcommunity.com/t/retroactive-grant-application-shieldedscan/59181";

const emptySubscribe = () => () => {};

/**
 * A one-line notice that the coinholder vote is open, above the nav on mainnet, until it closes.
 *
 * The server always renders it, so hydration never disagrees with cached HTML; the reader's clock
 * then hides it once the vote has closed, since a prerendered page can outlive the deadline in a
 * cache. Removed from the code after the vote. Neutral ink and no glow: it is information, not a
 * warning (amber belongs to the testnet strip).
 *
 * The close button hides it until the next full page load: nothing is stored, so a reload brings it
 * back. It appears only after hydration, because without JavaScript it could do nothing.
 */
export function VoteBanner() {
  const open = useSyncExternalStore(
    emptySubscribe,
    () => Date.now() < VOTE_CLOSES_MS,
    () => true,
  );
  // Zeno's console fills the window below the nav; a line above the nav would make it scroll.
  const pathname = usePathname();
  const [closed, setClosed] = useState(false);
  const hydrated = useHydrated();
  if (isTestnet || !open || closed || pathname === "/ai-agent") return null;
  return (
    <div className="relative border-b border-edge-faint bg-panel py-2 pr-10 pl-6 text-center text-xs sm:px-10">
      <span className="text-ink-dim">
        Coinholder voting is open until 29 Dec,{" "}
        <span className="whitespace-nowrap">20:00 UTC.</span>{" "}
      </span>
      <a
        href={PROPOSAL_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="whitespace-nowrap text-green underline underline-offset-2 hover:text-ink-bright"
      >
        see shieldedscan&apos;s proposal ↗
      </a>
      {hydrated && (
        <button
          type="button"
          onClick={() => setClosed(true)}
          aria-label="Close the vote notice"
          className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-ink-faint hover:text-ink-bright sm:h-6 sm:w-6"
        >
          <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden="true">
            <path
              d="M2 2l8 8M10 2l-8 8"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
}
