import type { TokenKind } from "@/domain";
import { formatSharePct } from "@/lib/format";

/**
 * The tokens tab's headline: what share of each direction stablecoins took. Both directions,
 * never netted, each over its own denominator. Every branch carries the window, as the flows
 * tab's sentence does, because the headline is what a screenshot travels with.
 *
 * The denominator includes unidentified tokens, which may themselves be stablecoins, so where a
 * direction has any the share is a floor and says "at least".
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
      ? `Stablecoins bought ${stableShare(inKinds, 0)} of the ZEC that came in${over}`
      : `No ZEC came in${over}`;
  const outPart =
    outTotal > 0
      ? `${stableShare(outKinds, 0)} of the ZEC that left became stablecoins`
      : "none left";
  return `${inPart}, and ${outPart}.`;
}

/**
 * One direction's stablecoin share, as a floor ("at least 24%") when part of that direction is
 * unidentified. `marker` is the word or sign the caller's space allows.
 */
export function stableShare(
  kinds: Record<TokenKind, number>,
  decimals = 1,
  marker = "at least ",
): string {
  const total = sum(kinds);
  const pct = formatSharePct((kinds.stable / total) * 100, decimals);
  return kinds.unidentified > 0 ? `${marker}${pct}` : pct;
}

export function sum(kinds: Record<TokenKind, number>): number {
  return kinds.native + kinds.stable + kinds.token + kinds.unidentified;
}
