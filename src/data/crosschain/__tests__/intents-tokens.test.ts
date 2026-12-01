import { describe, expect, it } from "vitest";
import { NATIVE_COIN_BY_CHAIN } from "@/domain";
import generated from "../intents-tokens.generated.json";
import {
  INTENTS_TOKENS_READ_ON,
  intentsNativeCoins,
  intentsToken,
  tickerFromVenueSymbol,
} from "../intents-tokens";

describe("the committed NEAR Intents token list", () => {
  it("is whole: a read day, a source, and every row shaped", () => {
    expect(INTENTS_TOKENS_READ_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(generated.source).toMatch(/^https:\/\//);
    const rows = Object.entries(generated.tokens);
    expect(rows.length).toBeGreaterThanOrEqual(100);
    for (const [assetId, t] of rows) {
      expect(assetId).toMatch(/^[\x21-\x7e]+$/);
      expect(t.chain).toMatch(/^[a-z0-9_-]+$/);
      expect(typeof t.symbol).toBe("string");
      expect(Number.isInteger(t.decimals)).toBe(true);
    }
  });

  it("names a token only by its exact asset id", () => {
    expect(intentsToken("nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near")).toEqual({
      chain: "SOL",
      symbol: "USDC",
    });
    expect(intentsToken("nep141:bnb.omdep.near")).toEqual({ chain: "BSC", symbol: "BNB" });
    // One character off is a different id, and names nothing.
    expect(intentsToken("nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690187.omft.near")).toBe(
      null,
    );
  });

  it("cuts the venue's listing annotations off a ticker and refuses anything else", () => {
    expect(tickerFromVenueSymbol("BTC(OMNI)")).toBe("BTC");
    expect(tickerFromVenueSymbol("USDT0(DEPRECATED)")).toBe("USDT0");
    expect(tickerFromVenueSymbol("XPL_(DEPRECATED)")).toBe("XPL");
    expect(tickerFromVenueSymbol("cbBTC")).toBe("cbBTC");
    expect(tickerFromVenueSymbol("two words")).toBeNull();
    expect(tickerFromVenueSymbol("\u0000")).toBeNull();
    expect(tickerFromVenueSymbol("X".repeat(25))).toBeNull();
  });

  it("agrees with the reviewed native-coin table wherever the list names a chain's coin", () => {
    const natives = intentsNativeCoins();
    // Base, Arbitrum and Tron are the chains whose coin was once stored under the chain's name.
    expect(natives).toMatchObject({ BASE: "ETH", ARB: "ETH", TRON: "TRX", CARDANO: "ADA" });
    for (const [chain, coin] of Object.entries(natives)) {
      // Zcash's own coin is not a counterpart, so the table need not carry it.
      if (chain === "ZEC") continue;
      expect(NATIVE_COIN_BY_CHAIN[chain]?.toUpperCase(), chain).toBe(coin.toUpperCase());
    }
  });
});
