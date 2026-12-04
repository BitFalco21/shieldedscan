import { describe, expect, it } from "vitest";
import { formatUsdCompact } from "@/lib/format";
import { formatUsdAtSwap, zcashUsdPair } from "../usd-at-swap";

describe("zcashUsdPair", () => {
  const leg = { zecAmountZat: 250_000_000, usdValueAtSwap: 100 };

  it("is the venue's figure, then the leg's ZEC at today's price", () => {
    expect(zcashUsdPair(leg, 60)).toEqual(["≈ $100.00", "≈ $150.00"]);
  });

  it("has no swap figure where the venue published none", () => {
    expect(zcashUsdPair({ ...leg, usdValueAtSwap: null }, 60)).toEqual([null, "≈ $150.00"]);
  });

  it("has no now without a live price", () => {
    expect(zcashUsdPair(leg, null)).toEqual(["≈ $100.00", null]);
  });
});

const side = { transfers: 4, zecAmountZat: 1, usdAtSwap: 12_345_678, usdCoveredTransfers: 4 };

describe("formatUsdAtSwap", () => {
  it("prints the dollars alone when every swap was priced", () => {
    expect(formatUsdAtSwap(side)).toBe(formatUsdCompact(12_345_678));
  });

  it("marks the figure a floor when some swap carried no price", () => {
    expect(formatUsdAtSwap({ ...side, usdCoveredTransfers: 3 })).toBe(
      `≥ ${formatUsdCompact(12_345_678)}`,
    );
  });
});
