import type { TokenKind } from "@/domain";

/**
 * Each token kind's colour in the tokens tab's by-kind bars. Flow hues, categorical: gold for a
 * chain's own coin, cyan for stablecoins, violet for other tokens, and the palette's neutral for
 * the unidentified rest, which is not a kind and should not look like one.
 */
export const TOKEN_KIND_CLASSES: Readonly<Record<TokenKind, string>> = {
  native: "flow-1",
  stable: "flow-6",
  token: "flow-5",
  unidentified: "flow-rest",
};

/** How the legend and the bars' spoken names call each kind. */
export const TOKEN_KIND_LABELS: Readonly<Record<TokenKind, string>> = {
  native: "native coins",
  stable: "stablecoins",
  token: "other tokens",
  unidentified: "unidentified",
};
