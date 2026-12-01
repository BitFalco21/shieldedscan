import generated from "./intents-tokens.generated.json";

/**
 * NEAR Intents' own token list, as committed by `scripts/fetch-intents-tokens.mjs`.
 *
 * The evidence standard for naming a token is an EXACT match on the venue's asset id: the venue
 * says which token that id is. Nothing here guesses a ticker from a contract address or from the
 * shape of an id.
 */

interface ListedToken {
  symbol: string;
  chain: string;
  decimals: number;
  contract: string | null;
  coingeckoId: string | null;
}

const TOKENS: Readonly<Record<string, ListedToken>> = generated.tokens;

/** Every listed token by asset id, as committed. */
export function intentsTokenList(): Readonly<Record<string, ListedToken>> {
  return TOKENS;
}

/** The day the list was read, for anyone asking how current a label is. */
export const INTENTS_TOKENS_READ_ON: string = generated.readOn;

/**
 * The venue's chain slug as this site spells a chain. Upper-cased, which matches every id-derived
 * chain the parser already stored (`eth`→ETH, `arb`→ARB, `tron`→TRON) and Midgard's `BSC`.
 */
export function intentsChainTicker(slug: string): string {
  return slug.toUpperCase();
}

/**
 * The venue's symbol as a ticker, or null when it cannot be one.
 *
 * Third-party text, so sanitised once here (architecture rule 9): a trailing venue annotation —
 * `BTC(OMNI)`, `USDT0(DEPRECATED)`, `XPL_(DEPRECATED)` — is the venue describing its own listing,
 * not part of the ticker, and is cut; anything left that is not a short run of printable,
 * space-free characters is refused. A space matters: `assetTickerIsKnown` reads one as the
 * parser's placeholder.
 */
export function tickerFromVenueSymbol(symbol: string): string | null {
  const cut = symbol.replace(/_?\([^)]*\)$/, "").trim();
  return /^[\x21-\x7e]{1,24}$/.test(cut) ? cut : null;
}

/** The chain and ticker the venue lists for `assetId`, or null when it does not list it. */
export function intentsToken(assetId: string): { chain: string; symbol: string } | null {
  const token = TOKENS[assetId];
  if (token === undefined) return null;
  const symbol = tickerFromVenueSymbol(token.symbol);
  return symbol === null ? null : { chain: intentsChainTicker(token.chain), symbol };
}

/**
 * Whether an id is the venue's spelling of a chain's own coin rather than a token contract. Three
 * shapes, all read off the list itself:
 *
 *   nep141:base.omft.near / nep141:bnb.omdep.near   an omni-bridged chain's coin (no contract)
 *   1cs_v1:btc:native:coin                          the 1Click spelling
 *   nep245:v2_1.omni.hot.tg:56_11111111111111111111 HOT bridge, whose all-ones tail marks the coin
 */
function isNativeId(assetId: string, token: ListedToken): boolean {
  if (token.contract !== null) return false;
  return (
    /^nep141:[a-z0-9]+\.om(ft|dep)\.near$/.test(assetId) ||
    /^1cs_v1:[a-z0-9]+:native:coin$/.test(assetId) ||
    /^nep245:v2_1\.omni\.hot\.tg:\d+_1{20}$/.test(assetId)
  );
}

/**
 * Each chain's own coin, as the venue's list names it: `BASE`→`ETH`, `TRON`→`TRX`. Only chains
 * whose coin the list establishes appear; a chain missing here has no evidenced native ticker.
 */
export function intentsNativeCoins(): Record<string, string> {
  const natives: Record<string, string> = {};
  for (const [assetId, token] of Object.entries(TOKENS)) {
    if (!isNativeId(assetId, token)) continue;
    const symbol = tickerFromVenueSymbol(token.symbol);
    if (symbol !== null) natives[intentsChainTicker(token.chain)] = symbol;
  }
  return natives;
}
