import type {
  CrossChainAggregate,
  CrossChainDirection,
  CrossChainTokenKey,
  CrossChainTransfer,
  CrossChainVolumeSide,
} from "./crosschain";
import { SETTLEMENT_ASSETS, aggregateCrossChain, assetTickerIsKnown } from "./crosschain";
import { addSides, protocolWindowStart } from "./crosschain-protocols";

/**
 * Which tokens ZEC is swapped for and from, per chain: the `/cross-chain/tokens` tab.
 */

/**
 * Each chain's own coin, by this site's chain ticker. A swap paying that coin is a "native"
 * swap; the same ticker on another chain (ETH on BNB Chain) is a bridged token.
 *
 * Reviewed, and held to NEAR Intents' own token list by a test: every native coin the list
 * establishes must agree with this table. The few entries the list cannot show (Midgard's own
 * chains) are each chain's documented coin. A chain missing here has no evidenced coin, so a
 * swap on it is never called native by guess.
 */
export const NATIVE_COIN_BY_CHAIN: Readonly<Record<string, string>> = {
  ABS: "ETH",
  ADI: "ADI",
  ALEO: "ALEO",
  APTOS: "APT",
  ARB: "ETH",
  AVAX: "AVAX",
  BASE: "ETH",
  BCH: "BCH",
  BERA: "BERA",
  BSC: "BNB",
  BTC: "BTC",
  CARDANO: "ADA",
  DASH: "DASH",
  DOGE: "DOGE",
  ETH: "ETH",
  FOGO: "FOGO",
  // Midgard's Cosmos Hub; its coin is ATOM (`GAIA.ATOM`).
  GAIA: "ATOM",
  GNOSIS: "xDAI",
  HOOD: "ETH",
  KUJI: "KUJI",
  LTC: "LTC",
  MAYA: "CACAO",
  MONAD: "MON",
  MOVEMENT: "MOVE",
  NEAR: "NEAR",
  OP: "ETH",
  PLASMA: "XPL",
  POL: "POL",
  PRL: "PRL",
  QTC: "QTC",
  SCROLL: "ETH",
  SOL: "SOL",
  STARKNET: "STRK",
  STELLAR: "XLM",
  SUI: "SUI",
  THOR: "RUNE",
  TRON: "TRX",
  XLAYER: "OKB",
  XRD: "XRD",
  XRP: "XRP",
};

/**
 * Fiat-pegged tokens, by ticker as their issuers name them. Upper-cased for the lookup, so a
 * venue's `USDe` and another's `USDE` are one stablecoin.
 */
export const STABLECOINS: ReadonlySet<string> = new Set([
  "BUSD",
  "DAI",
  "EURE",
  "FRAX",
  "GBPE",
  "PYUSD",
  "TUSD",
  "USD1",
  "USDC",
  "USDCX",
  "USDE",
  "USDF",
  "USDG",
  "USDS",
  "USDT",
  "USDT0",
  "XDAI",
]);

/**
 * The placeholder for a chain's own coin whose ticker no evidence establishes. Like `"<CHAIN>
 * asset"` it holds a space, so `assetTickerIsKnown` never reads it as a ticker.
 */
export function nativeCoinPlaceholder(chain: string): string {
  return `${chain} native coin`;
}

export type TokenKind = "native" | "stable" | "token" | "unidentified";

/** The kinds in the order the page draws them. */
export const TOKEN_KINDS: readonly TokenKind[] = ["native", "stable", "token", "unidentified"];

/**
 * What a counterpart token is. A placeholder is "unidentified" — the venue named it by contract
 * only — except the native-coin placeholder, which is the chain's coin under an unknown ticker.
 * A wrapped claim is a token even when its ticker is a chain's coin: wrapped ZEC is not ZEC.
 */
export function tokenKind(t: CrossChainTokenKey): TokenKind {
  if (t.asset === nativeCoinPlaceholder(t.chain)) return "native";
  if (!assetTickerIsKnown(t.asset)) return "unidentified";
  if (t.synthetic) return "token";
  const ticker = t.asset.toUpperCase();
  if (STABLECOINS.has(ticker)) return "stable";
  return NATIVE_COIN_BY_CHAIN[t.chain]?.toUpperCase() === ticker ? "native" : "token";
}

/** One counterpart token on one chain over the window. */
export interface CrossChainTokenRow extends CrossChainTokenKey {
  in: CrossChainVolumeSide;
  out: CrossChainVolumeSide;
}

export interface CrossChainTokenSummary {
  /** The window echoed, in days; null for all-time. */
  windowDays: number | null;
  /** Unix seconds the window starts at (a UTC midnight); null for all-time. */
  windowStart: number | null;
  /** Every token on every chain, largest first by ZEC across both directions. */
  rows: CrossChainTokenRow[];
  /** Bounds of what was counted; both 0 when nothing was. */
  firstAt: number;
  lastAt: number;
}

/** The tab's summary from a `token`-grouped aggregate: the API path and the fixtures alike. */
export function tokenSummaryFromAggregate(
  aggregate: CrossChainAggregate,
  windowDays: number | null,
  windowStart: number | null,
): CrossChainTokenSummary {
  const rows: CrossChainTokenRow[] = [];
  for (const g of aggregate.groups) {
    if (g.token === undefined) continue;
    rows.push({ ...g.token, in: g.in, out: g.out });
  }
  return {
    windowDays,
    windowStart,
    rows: rows.sort((a, b) => zatBoth(b) - zatBoth(a)),
    firstAt: aggregate.firstAt,
    lastAt: aggregate.lastAt,
  };
}

/** The whole tab from an in-memory list of transfers — the fixture path. */
export function buildTokenSummary(
  transfers: readonly CrossChainTransfer[],
  windowDays: number | null,
  nowSeconds: number,
): CrossChainTokenSummary {
  const counted = transfers.filter((t) => !SETTLEMENT_ASSETS.includes(t.counterpartAsset));
  const windowStart = protocolWindowStart(windowDays, nowSeconds);
  const aggregate = aggregateCrossChain(
    counted,
    windowStart === null ? {} : { fromTimestamp: windowStart },
    "token",
  );
  return tokenSummaryFromAggregate(aggregate, windowDays, windowStart);
}

const zatBoth = (r: { in: CrossChainVolumeSide; out: CrossChainVolumeSide }): number =>
  r.in.zecAmountZat + r.out.zecAmountZat;

const EMPTY_SIDE: CrossChainVolumeSide = {
  transfers: 0,
  zecAmountZat: 0,
  usdAtSwap: 0,
  usdCoveredTransfers: 0,
};

/**
 * One token across every chain it crossed from: the table's row, its chains beneath it.
 *
 * Tokens are joined by ticker (upper-cased), a wrapped claim apart from the thing it wraps.
 * Every unidentified row is one group, `ticker: null`, since nothing says two unnamed contracts
 * are the same token; its chains are listed beneath it as for any other.
 */
export interface CrossChainTokenGroup {
  /** Stable across renders: the upper-cased ticker, `:wrapped` for a claim, or `unidentified`. */
  id: string;
  /** The ticker as the largest row spells it; null for the unidentified bucket. */
  ticker: string | null;
  kind: TokenKind;
  synthetic: boolean;
  /** Largest first by ZEC across both directions. */
  chains: CrossChainTokenRow[];
  in: CrossChainVolumeSide;
  out: CrossChainVolumeSide;
}

function groupId(row: CrossChainTokenRow): string {
  const kind = tokenKind(row);
  if (kind === "unidentified") return "unidentified";
  // An unknown-ticker native coin is its own chain's coin; two of them are not one token.
  if (!assetTickerIsKnown(row.asset)) return row.asset;
  return `${row.asset.toUpperCase()}${row.synthetic ? ":wrapped" : ""}`;
}

/** The rows folded into tokens, largest first by ZEC across both directions. */
export function groupTokenRows(rows: readonly CrossChainTokenRow[]): CrossChainTokenGroup[] {
  const by = new Map<string, CrossChainTokenRow[]>();
  for (const row of rows) {
    const id = groupId(row);
    by.set(id, [...(by.get(id) ?? []), row]);
  }
  const groups: CrossChainTokenGroup[] = [];
  for (const [id, members] of by) {
    const chains = [...members].sort((a, b) => zatBoth(b) - zatBoth(a));
    const lead = chains[0] as CrossChainTokenRow;
    const kind = tokenKind(lead);
    groups.push({
      id,
      ticker: kind === "unidentified" ? null : lead.asset,
      // A ticker is a stablecoin or not wherever it sits, but native on one chain and bridged
      // on another (ETH on Ethereum, ETH on BNB Chain); the group takes its largest row's kind.
      kind,
      synthetic: lead.synthetic,
      chains,
      in: chains.reduce((s, r) => addSides(s, r.in), EMPTY_SIDE),
      out: chains.reduce((s, r) => addSides(s, r.out), EMPTY_SIDE),
    });
  }
  return groups.sort((a, b) => zatBoth(b) - zatBoth(a) || a.id.localeCompare(b.id));
}

/** ZEC crossed in one direction, per kind. */
export function tokenKindTotals(
  rows: readonly CrossChainTokenRow[],
  direction: CrossChainDirection,
): Record<TokenKind, number> {
  const totals: Record<TokenKind, number> = { native: 0, stable: 0, token: 0, unidentified: 0 };
  for (const row of rows) totals[tokenKind(row)] += row[direction].zecAmountZat;
  return totals;
}
