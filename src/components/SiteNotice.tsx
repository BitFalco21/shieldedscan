"use client";

import { usePathname } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import Link from "@/components/Link";
import { isTestnet } from "@/lib/network";
import { PROPOSAL_URL, siteNoticeAt, VOTE_CLOSES_MS, type SiteNoticeKind } from "@/lib/site-notice";
import { useHydrated } from "@/lib/use-hydrated";

const LINK_CLASS =
  "whitespace-nowrap text-green underline underline-offset-2 hover:text-ink-bright";

/** Wakes a tab left open across the close, so it switches without a reload. */
function subscribeToClose(onChange: () => void) {
  const wait = VOTE_CLOSES_MS - Date.now();
  if (wait <= 0) return () => {};
  const timer = setTimeout(onChange, wait + 1_000);
  return () => clearTimeout(timer);
}

export interface SiteNoticeProps {
  /** What the server rendered, so hydration matches HTML that may have sat in a cache. */
  rendered: SiteNoticeKind;
}

/**
 * The one-line notice above the nav on mainnet: the open vote, then a request for donations.
 *
 * The reader's clock corrects a cached page that still shows the vote. Neutral ink and no glow: it
 * is information, not a warning (amber belongs to the testnet strip).
 *
 * The close button hides it until the next full page load: nothing is stored, so the next visit
 * shows it again. It appears only after hydration, because without JavaScript it could do nothing.
 */
export function SiteNotice({ rendered }: SiteNoticeProps) {
  const kind = useSyncExternalStore(
    subscribeToClose,
    // A server that says the vote is over outranks a reader's clock running behind.
    () => (rendered === "donate" ? "donate" : siteNoticeAt(Date.now())),
    () => rendered,
  );
  const pathname = usePathname();
  const [closed, setClosed] = useState<SiteNoticeKind | null>(null);
  const hydrated = useHydrated();
  // Zeno's console fills the window below the nav; a line above the nav would make it scroll.
  if (isTestnet || closed === kind || pathname === "/ai-agent") return null;
  if (kind === "donate" && pathname === "/donate") return null;
  return (
    <div className="relative border-b border-edge-faint bg-panel py-2 pr-10 pl-6 text-center text-xs sm:px-10">
      {kind === "vote" ? (
        <>
          <span className="text-ink-dim">
            Coinholder voting is open until 29 Dec,{" "}
            <span className="whitespace-nowrap">20:00 UTC.</span>{" "}
          </span>
          <a href={PROPOSAL_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            see shieldedscan&apos;s proposal ↗
          </a>
        </>
      ) : (
        <>
          <span className="hidden text-ink-dim sm:inline">
            ShieldedScan is free, open source and bootstrapped. Donations help keep it online and
            growing. If it helps you, please consider one.{" "}
          </span>
          <span className="text-ink-dim sm:hidden">
            Free, open source and bootstrapped. Donations keep it going.{" "}
          </span>
          <Link href="/donate" className={LINK_CLASS}>
            donate →
          </Link>
        </>
      )}
      {hydrated && (
        <button
          type="button"
          onClick={() => setClosed(kind)}
          aria-label={kind === "vote" ? "Close the vote notice" : "Close the donation notice"}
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
