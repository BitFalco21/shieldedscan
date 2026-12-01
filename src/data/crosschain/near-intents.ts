import { createHash } from "node:crypto";
import {
  type CrossChainTransfer,
  NATIVE_COIN_BY_CHAIN,
  ZATS_PER_ZEC,
  ZCASH_CHAIN,
  classifyZcashAddress,
  nativeCoinPlaceholder,
} from "@/domain";
import { parseFiniteOrNull } from "@/lib/finite";
import { intentsChainTicker, intentsToken, intentsTokenList } from "./intents-tokens";

/**
 * NEAR Intents transaction → `CrossChainTransfer`. Pure: no fetch, no clock, no config.
 * Verified against a live capture (`__fixtures__/near-intents.json`).
 *
 * Units differ from Midgard in three ways, each producing plausible-but-wrong output if
 * conflated:
 *   - `createdAtTimestamp` is seconds (Midgard's `date` is nanoseconds).
 *   - The ZEC leg's raw `amountIn`/`amountOut` is zatoshis, so it is used directly.
 *   - The counter leg's raw amount is in that asset's native decimals (1e18 for ETH), not
 *     Midgard's universal 1e8 — so the counter side uses `*Formatted`.
 */

interface IntentsTx {
  originAsset?: string;
  destinationAsset?: string;
  depositAddress?: string;
  depositMemo?: string | null;
  status?: string;
  createdAtTimestamp?: number;
  /** Integer minor units. Zatoshis on a ZEC leg; the asset's native decimals otherwise. */
  amountIn?: string;
  amountOut?: string;
  amountInFormatted?: string;
  amountOutFormatted?: string;
  amountInUsd?: string;
  amountOutUsd?: string;
  nearTxHashes?: string[];
  recipient?: string;
  originChainTxHashes?: string[];
  destinationChainTxHashes?: string[];
  /** The venue's own unique id for the intent. Preferred as the row identity. */
  intentHashes?: string;
  /** The end user's address on the origin chain, when the venue publishes it. */
  senders?: string[];
  /** `ORIGIN_CHAIN` when funds were deposited on-chain; `INTENTS` when they were not. */
  depositType?: string;
  /** `DESTINATION_CHAIN` when funds were delivered on-chain; `INTENTS` when they were not. */
  recipientType?: string;
}

/**
 * Did the ZEC leg actually touch the Zcash chain?
 *
 * Intents settles some swaps entirely inside its own ledger: the user already holds
 * `nep141:zec.omft.near` and trades it without any Zcash transaction. Those rows look like
 * cross-chain transfers apart from these two fields, so including them would count ZEC
 * flow that never crossed the boundary and put a NEAR account id in `zcashAddress`.
 *
 * The tx-hash fallback covers the field being renamed or dropped — a real on-chain leg
 * always publishes a hash, an internal one never does — so a schema change degrades to a
 * heuristic instead of silently dropping every row.
 */
function zecLegTouchedZcash(tx: IntentsTx, zecIsOrigin: boolean): boolean {
  const declared = zecIsOrigin ? tx.depositType : tx.recipientType;
  const onChain = zecIsOrigin ? "ORIGIN_CHAIN" : "DESTINATION_CHAIN";
  if (declared === onChain) return true;
  if (typeof declared === "string") return false;
  const hash = zecIsOrigin ? tx.originChainTxHashes?.[0] : tx.destinationChainTxHashes?.[0];
  return Boolean(hash);
}

/**
 * Reviewed overrides, ahead of the venue's own token list (`intents-tokens.ts`).
 *
 * Each address is the canonical deployment, corroborated by the venue's own USD figures (each
 * stablecoin divides out to $1.00). They win over the list so a label already published does not
 * change under a venue's rename (it lists Arbitrum's USDT as `USDT0`).
 *
 * Add an entry only with the same evidence. A contract in neither table keeps the
 * `<CHAIN> asset` fallback; guessing a ticker from an address is how a page ends up confidently
 * wrong.
 */
const TOKEN_SYMBOLS: Record<string, string> = {
  "arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831": "USDC",
  "arb-0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9": "USDT",
  "base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC",
  "eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
  "eth-0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "eth-0x6982508145454ce325ddbe47a25d4ec3d2311933": "PEPE",
  "tron-d28a265909efecdcee7c5028585214ea0b96f015": "USDT",
};

/**
 * Whether an id names Zcash's own ZEC — the Zcash side of a swap — read from the id's shape.
 *
 *   nep141:zec.omft.near                Zcash ZEC
 *   1cs_v1:near:nep141:zec.omft.near    the same token in the 1Click spelling
 *
 * Kept exactly as the parser has always decided it, and never from the token list: which side of
 * a swap is Zcash decides whether a row exists at all, and `zecLegTouchedZcash` then rejects a
 * swap that settled inside Intents. The list only names the other side.
 */
export function isZcashZec(asset: string): boolean {
  const parts = asset.split(":");
  if (parts[0] === "1cs_v1" && parts.length >= 3) {
    return parts[2] === "native"
      ? parts[1]?.toLowerCase() === "zec"
      : isZcashZec(parts.slice(2).join(":"));
  }
  return /^zec(-.*)?\.omft\.near$/.test(parts[parts.length - 1] ?? "");
}

/**
 * The bridge spellings that put a token on another chain, keyed as the id writes them: the head
 * of `<head>-<contract>.omft.near` / `.omdep.near` (`bnb`), or the numeric chain of the HOT
 * bridge's `nep245:v2_1.omni.hot.tg:<n>_…` (`56`). Learned from the venue's own list, so a token
 * the list does not carry still sits on the chain its namespace says (BNB Chain, not NEAR).
 */
const BRIDGE_CHAINS: ReadonlyMap<string, string> = (() => {
  const chains = new Map<string, string>();
  for (const [assetId, token] of Object.entries(intentsTokenList())) {
    const head = /^nep141:([a-z0-9]+)(?:-[^.]+)?\.om(?:ft|dep)\.near$/.exec(assetId)?.[1];
    const hot = /^nep245:v2_1\.omni\.hot\.tg:(\d+)_/.exec(assetId)?.[1];
    const key = head ?? (hot === undefined ? undefined : `hot:${hot}`);
    if (key !== undefined) chains.set(key, intentsChainTicker(token.chain));
  }
  return chains;
})();

interface ResolvedAsset {
  chain: string;
  /** The ticker, or null when no evidence names it. */
  symbol: string | null;
  /** The id is the chain's own coin, whatever its ticker. */
  native: boolean;
  /** A wrapped claim: ZEC held on another chain. */
  synthetic: boolean;
}

/**
 * The chain and token an Intents id names, in order of evidence:
 *
 *  1. Zcash's own ZEC, by the id's shape (`isZcashZec`).
 *  2. A reviewed override (`TOKEN_SYMBOLS`).
 *  3. An exact match in the venue's own token list.
 *  4. The id's shape alone: the chain its namespace says, and for a chain's own coin
 *     (`nep141:base.omft.near`, `1cs_v1:base:native:coin`) the coin `NATIVE_COIN_BY_CHAIN`
 *     names. Never the chain's name as its ticker: native ETH on Base is ETH, not "BASE".
 *
 * Whatever is left has no ticker, and the caller labels it rather than guessing.
 */
export function resolveIntentsAsset(asset: string): ResolvedAsset {
  if (isZcashZec(asset))
    return { chain: ZCASH_CHAIN, symbol: "ZEC", native: true, synthetic: false };

  const parts = asset.split(":");
  // `1cs_v1:near:nep141:<id>` is the 1Click spelling of the NEAR token `nep141:<id>`, so it names
  // what that id names (`btc.omft.near` is BTC on Bitcoin, `wrap.near` NEAR). Only where the
  // plain id names nothing does a listing under the 1Click spelling decide.
  if (parts[0] === "1cs_v1" && parts[1] === "near" && parts[2] === "nep141" && parts.length > 3) {
    const plain = resolveIntentsAsset(`nep141:${parts.slice(3).join(":")}`);
    if (plain.symbol !== null || intentsToken(asset) === null) return plain;
  }
  const oneClick = parts[0] === "1cs_v1" && parts.length >= 3;
  const id = parts[parts.length - 1] ?? asset;
  const bridged = /^([a-z0-9]+)(-[^.]+)?\.om(?:ft|dep)\.near$/.exec(id);
  const head = bridged === null ? null : `${bridged[1]}${bridged[2] ?? ""}`;

  if (head !== null && TOKEN_SYMBOLS[head] !== undefined) {
    const chain = BRIDGE_CHAINS.get(bridged?.[1] ?? "") ?? (bridged?.[1] ?? "").toUpperCase();
    return { chain, symbol: TOKEN_SYMBOLS[head], native: false, synthetic: false };
  }
  // NEAR's own coin moves through Intents wrapped; the list says `wNEAR`, every stored row and
  // every reader says NEAR, as for ETH held as WETH by a bridge.
  if (asset === "nep141:wrap.near") {
    return { chain: "NEAR", symbol: "NEAR", native: true, synthetic: false };
  }
  // Toncoin: the list files it under TON with no contract and CoinGecko's `the-open-network`, but
  // under its pre-launch name GRAM. Every exchange and reader calls it TON.
  if (asset === "nep245:v2_1.omni.hot.tg:1117_") {
    return { chain: "TON", symbol: "TON", native: true, synthetic: false };
  }

  const listed = intentsToken(asset);
  if (listed !== null) {
    const symbol = listed.symbol;
    const zecElsewhere = symbol.toUpperCase() === "ZEC" && listed.chain !== ZCASH_CHAIN;
    return {
      chain: listed.chain,
      symbol,
      native: NATIVE_COIN_BY_CHAIN[listed.chain]?.toUpperCase() === symbol.toUpperCase(),
      synthetic: zecElsewhere,
    };
  }

  // Unlisted: the chain from the id's own namespace.
  if (oneClick) {
    const chain = (parts[1] ?? "").toUpperCase();
    const native = parts[2] === "native";
    return {
      chain,
      symbol: native ? (NATIVE_COIN_BY_CHAIN[chain] ?? null) : null,
      native,
      synthetic: false,
    };
  }
  if (bridged !== null) {
    const chain = BRIDGE_CHAINS.get(bridged[1] ?? "") ?? (bridged[1] ?? "").toUpperCase();
    const native = bridged[2] === undefined;
    return {
      chain,
      symbol: native ? (NATIVE_COIN_BY_CHAIN[chain] ?? null) : null,
      native,
      synthetic: false,
    };
  }
  const hot = /^v2_1\.omni\.hot\.tg$/.test(parts[1] ?? "") ? /^(\d+)_/.exec(id)?.[1] : undefined;
  if (hot !== undefined) {
    const chain = BRIDGE_CHAINS.get(`hot:${hot}`) ?? "NEAR";
    return { chain, symbol: null, native: false, synthetic: false };
  }
  // NEP-141 tokens that are not bridged, and anything unrecognised, live on NEAR.
  return {
    chain: "NEAR",
    symbol: id === "wrap.near" ? "NEAR" : null,
    native: id === "wrap.near",
    synthetic: false,
  };
}

/** `nep141:eth-0xa0b8….omft.near` → `ETH`; `1cs_v1:btc:native:coin` → `BTC`. */
export function chainFromIntentsAsset(asset: string): string {
  return resolveIntentsAsset(asset).chain;
}

/**
 * `nep141:btc.omft.near` → `BTC`; `nep141:base.omft.near` → `ETH`. Null when neither a reviewed
 * table nor the venue's own list names the token, rather than a guess from the contract address.
 */
export function symbolFromIntentsAsset(asset: string): string | null {
  return resolveIntentsAsset(asset).symbol;
}

/**
 * The label a counterpart leg is stored under: its ticker, or, without one, a placeholder that
 * says why (`assetTickerIsKnown` reads either placeholder as "no ticker").
 */
export function intentsAssetLabel(asset: string): string {
  const r = resolveIntentsAsset(asset);
  if (r.symbol !== null) return r.symbol;
  return r.native ? nativeCoinPlaceholder(r.chain) : `${r.chain} asset`;
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

/**
 * `intentHashes` is the venue's own unique id and is base58, so it is URL-safe as-is.
 *
 * The fallback hashes (deposit address, memo, created-at): Intents has no single
 * canonical tx hash — one transfer touches two or three chains — and `depositAddress`
 * alone is reused across deposits, so the triple is what makes it unique. It is hashed
 * only to keep the id short enough to sit in a route path.
 */
function intentsId(tx: IntentsTx): string {
  const hash = tx.intentHashes;
  if (typeof hash === "string" && hash.length > 0 && BASE58.test(hash)) {
    return `near-intents-${hash}`;
  }
  const natural = `${tx.depositAddress ?? ""}|${tx.depositMemo ?? ""}|${tx.createdAtTimestamp ?? 0}`;
  return `near-intents-${createHash("sha256").update(natural).digest("hex").slice(0, 16)}`;
}

/**
 * The ZEC leg in zatoshis.
 *
 * Prefers the raw integer, which is already zatoshis and exact. It is also the settled
 * amount where `*Formatted` is the quote: the two can diverge on payout legs, and
 * `amountOutUsd` divides out to a price consistent with the raw figure. Falls back to the
 * decimal string if the raw field is missing.
 */
function zecLegZat(raw: string | undefined, formatted: string | undefined): number {
  if (typeof raw === "string" && /^\d+$/.test(raw)) return Number(raw);
  const n = Number(formatted);
  return Number.isFinite(n) ? Math.round(n * ZATS_PER_ZEC) : NaN;
}

/** Returns the address only if it is recognisably a Zcash address, else null. */
function zcashAddressOrNull(address: string | undefined): string | null {
  return classifyZcashAddress(address) === null ? null : (address ?? null);
}

export function parseIntentsTransactions(root: unknown): CrossChainTransfer[] {
  if (!Array.isArray(root)) return [];

  const transfers: CrossChainTransfer[] = [];
  for (const tx of root as IntentsTx[]) {
    if (tx?.status !== "SUCCESS" || !tx.originAsset || !tx.destinationAsset) continue;

    // The Zcash side by the id's shape alone, never by the list: a list entry on chain `zec` that
    // is not Zcash's own coin must not turn a token's raw amount into a ZEC crossing.
    const zecIsOrigin = isZcashZec(tx.originAsset);
    const zecIsDest = isZcashZec(tx.destinationAsset);
    // ZEC on neither side, or on both, is not a Zcash boundary crossing.
    if (zecIsOrigin === zecIsDest) continue;
    // Nor is a swap that settled inside Intents without touching Zcash.
    if (!zecLegTouchedZcash(tx, zecIsOrigin)) continue;

    const zecAmountZat = zecIsOrigin
      ? zecLegZat(tx.amountIn, tx.amountInFormatted)
      : zecLegZat(tx.amountOut, tx.amountOutFormatted);
    if (!Number.isFinite(zecAmountZat) || zecAmountZat <= 0) continue;

    const counterAsset = zecIsOrigin ? tx.destinationAsset : tx.originAsset;
    const counter = resolveIntentsAsset(counterAsset);
    const counterAmount = Number(zecIsOrigin ? tx.amountOutFormatted : tx.amountInFormatted);

    transfers.push({
      id: intentsId(tx),
      direction: zecIsOrigin ? "out" : "in",
      protocol: "near-intents",
      counterpartChain: counter.chain,
      // Without a ticker the label says so, after its chain; guessing from the contract address
      // would not be honest.
      counterpartAsset: intentsAssetLabel(counterAsset),
      // Kept verbatim, so a later list can re-resolve the label without re-reading the venue.
      counterpartAssetId: counterAsset,
      // ZEC the venue lists on another chain (Solana, Starknet) is a wrapped claim, labelled as
      // one like Maya's synths.
      counterpartIsSynthetic: counter.synthetic,
      counterpartAmount: Number.isFinite(counterAmount) ? counterAmount : null,
      counterpartTxHash:
        (zecIsOrigin ? tx.destinationChainTxHashes?.[0] : tx.originChainTxHashes?.[0]) ?? null,
      zcashTxid:
        (zecIsOrigin
          ? tx.originChainTxHashes?.[0]
          : tx.destinationChainTxHashes?.[0]
        )?.toLowerCase() ?? null,
      // Outbound the counterparty is the recipient; inbound it is whoever funded the
      // swap, preferring the real sender over the protocol's deposit address.
      counterpartAddress:
        (zecIsOrigin ? tx.recipient : (tx.senders?.[0] ?? tx.depositAddress)) ?? null,
      // Outbound, prefer the real sender over the protocol's ephemeral deposit address, so the
      // boundary address means the same thing as on Midgard. `senders` is not always a Zcash
      // account, so it is used only when it parses as a Zcash address.
      zcashAddress: zecIsOrigin
        ? (zcashAddressOrNull(tx.senders?.[0]) ?? zcashAddressOrNull(tx.depositAddress))
        : zcashAddressOrNull(tx.recipient),
      zecAmountZat,
      // Kept in both directions: the venue indexes its explorer by this address. Never shown as a
      // boundary address — see the field's docstring.
      venueDepositAddress: tx.depositAddress ?? null,
      usdValueAtSwap: parseFiniteOrNull(zecIsOrigin ? tx.amountInUsd : tx.amountOutUsd),
      // The other leg's published figure — the venue states both sides.
      counterpartUsdAtSwap: parseFiniteOrNull(zecIsOrigin ? tx.amountOutUsd : tx.amountInUsd),
      // Only SUCCESS rows are requested and parsed, so status is always settled.
      status: "completed",
      timestamp: tx.createdAtTimestamp ?? 0,
    });
  }
  return transfers;
}
