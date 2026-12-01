import { describe, expect, it } from "vitest";
import { parseTokenList } from "../fetch-intents-tokens.mjs";

const token = (assetId: string, over: Record<string, unknown> = {}) => ({
  assetId,
  blockchain: "sol",
  symbol: "USDC",
  decimals: 6,
  contractAddress: "EPjF",
  coingeckoId: "usd-coin",
  price: 1,
  ...over,
});

const many = (n: number) => Array.from({ length: n }, (_, i) => token(`nep141:t${i}.near`));

describe("the token list refresh is whole or kept", () => {
  it("keeps the venue's fields, keyed and sorted by asset id, and drops prices", () => {
    const tokens = parseTokenList([token("nep141:b.near"), token("nep141:a.near"), ...many(100)]);
    expect(Object.keys(tokens)[0]).toBe("nep141:a.near");
    expect(tokens["nep141:a.near"]).toEqual({
      symbol: "USDC",
      chain: "sol",
      decimals: 6,
      contract: "EPjF",
      coingeckoId: "usd-coin",
    });
  });

  it("refuses a short list, a duplicate id or a malformed row", () => {
    expect(() => parseTokenList(many(99))).toThrow(/below the floor/);
    expect(() => parseTokenList([...many(100), token("nep141:t0.near")])).toThrow(/duplicate/);
    expect(() => parseTokenList([...many(100), token("x", { decimals: "6" })])).toThrow(/decimals/);
    expect(() => parseTokenList({ tokens: [] })).toThrow(/not an array/);
  });
});
