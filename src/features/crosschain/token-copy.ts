import type { TokenKind } from "@/domain";
import { formatSharePct } from "@/lib/format";

/**
 * The tokens tab's headline: what share of each direction stablecoins took. Both directions,
 * never netted, each over its own denominator. Every branch carries the window, as the flows
 * tab's sentence does, because the headline is what a screenshot travels with.
 */
export function stablecoinHeadline(
  inKinds: Record<TokenKind, number>,
  outKinds: Record<TokenKind, number>,
  phrase: string | null,
): string {
  const over = phrase === null ? "" : ` over ${phrase}`;
  const inTotal = sum(inKinds);
  const outTotal = sum(outKinds);
  const inPart =
    inTotal > 0
      ? `Stablecoins bought ${formatSharePct((inKinds.stable / inTotal) * 100, 0)} of the ZEC that came in${over}`
      : `No ZEC came in${over}`;
  const outPart =
    outTotal > 0
      ? `${formatSharePct((outKinds.stable / outTotal) * 100, 0)} of the ZEC that left became stablecoins`
      : "none left";
  return `${inPart}, and ${outPart}.`;
}

export function sum(kinds: Record<TokenKind, number>): number {
  return kinds.native + kinds.stable + kinds.token + kinds.unidentified;
}
