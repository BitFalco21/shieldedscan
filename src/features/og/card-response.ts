import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { JBM_EXTRABOLD_B64, JBM_REGULAR_B64 } from "./fonts.generated";

/**
 * satori cannot read woff2, so the cards render from TTF subsets (`brand/subset-og-fonts.py`)
 * embedded base64 in a generated module. Not a file read: `fetch(new URL(..., import.meta.url))`
 * is unimplemented in this runtime, and an `fs` read depends on deployment file tracing.
 */
const FONTS = [
  {
    name: "JBM",
    data: Buffer.from(JBM_REGULAR_B64, "base64"),
    weight: 400 as const,
    style: "normal" as const,
  },
  {
    name: "JBM",
    data: Buffer.from(JBM_EXTRABOLD_B64, "base64"),
    weight: 800 as const,
    style: "normal" as const,
  },
];

export interface CardCache {
  /** How long a CDN answers with this image before asking for a new one. */
  freshSeconds: number;
  /** After that, how long it may still answer with the old one while the new one renders. */
  staleSeconds?: number;
}

/**
 * A share card as an image a CDN may keep. Drawing one takes tens of milliseconds of CPU, and
 * `ImageResponse` on its own tells every cache to ask again each time.
 */
export function cardResponse(
  card: ReactElement,
  size: { width: number; height: number },
  { freshSeconds, staleSeconds }: CardCache,
): ImageResponse {
  const stale = staleSeconds === undefined ? "" : `, stale-while-revalidate=${staleSeconds}`;
  return new ImageResponse(card, {
    ...size,
    fonts: FONTS,
    headers: { "Cache-Control": `public, max-age=0, s-maxage=${freshSeconds}${stale}` },
  });
}
