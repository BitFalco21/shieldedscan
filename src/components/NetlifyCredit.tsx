"use client";

import { usePathname } from "next/navigation";
import { NETLIFY_URL } from "@/lib/links";

export type NetlifyCreditProps = Record<string, never>;

/**
 * The host's open-source plan asks for this link, in these words, on the main page or on every
 * internal one. It is on the internal ones, so the homepage stays short.
 */
export function NetlifyCredit(_props: NetlifyCreditProps) {
  if (usePathname() === "/") return null;
  return (
    <a
      href={NETLIFY_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="text-ink-faint hover:text-green"
    >
      This site is powered by Netlify
    </a>
  );
}
