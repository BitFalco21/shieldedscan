import { describe, expect, it } from "vitest";
import {
  fdldfFallbackZat,
  minerFeeShareZat,
  nsmInflowFromFeesZat,
  nu8ActiveAt,
  unspendablePools,
} from "../consensus";
import { NU7_HEIGHT } from "../halving";

describe("minerFeeShareZat", () => {
  it("leaves every fee to the miner before NU7", () => {
    expect(minerFeeShareZat("mainnet", NU7_HEIGHT - 1, 402_368)).toBe(402_368);
  });

  it("leaves the miner 40% from NU7, rounding the 60% down on the block total", () => {
    expect(minerFeeShareZat("mainnet", NU7_HEIGHT, 10_000)).toBe(4_000);
    // 6 × 402,368 / 10 = 241,420.8, floored to 241,420 removed: the remainder favours the miner.
    expect(minerFeeShareZat("mainnet", NU7_HEIGHT, 402_368)).toBe(160_948);
    expect(minerFeeShareZat("mainnet", NU7_HEIGHT, 0)).toBe(0);
  });

  it("follows each network's own NU7 height", () => {
    expect(minerFeeShareZat("testnet", 4_465_025, 10_000)).toBe(10_000);
    expect(minerFeeShareZat("testnet", 4_465_026, 10_000)).toBe(4_000);
  });
});

describe("unspendablePools", () => {
  it("is the NU6 lockbox, Sprout from NU7, and the FDLDF lockbox from NU8", () => {
    expect(unspendablePools("mainnet", NU7_HEIGHT - 1)).toEqual(["lockbox"]);
    expect(unspendablePools("mainnet", NU7_HEIGHT)).toEqual(["lockbox", "sprout"]);
    expect(unspendablePools("testnet", 4_725_999)).toEqual(["lockbox", "sprout"]);
    expect(unspendablePools("testnet", 4_726_000)).toEqual(["lockbox", "fdldf", "sprout"]);
  });
});

describe("NU8", () => {
  it("has a testnet height and none on mainnet", () => {
    expect(nu8ActiveAt("testnet", 4_725_999)).toBe(false);
    expect(nu8ActiveAt("testnet", 4_726_000)).toBe(true);
    expect(nu8ActiveAt("mainnet", Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("leaves the FDLDF lockbox at zero by consensus wherever no stream can fill it", () => {
    expect(fdldfFallbackZat("mainnet", 3_700_000)).toBe(0);
    expect(fdldfFallbackZat("testnet", 4_726_000)).toBe(0);
  });

  it("stops reading the NSM's intake from fees alone at NU8, where ZIP 233 adds to it", () => {
    expect(nsmInflowFromFeesZat("testnet", 4_725_999, 250_000)).toBe(150_000);
    expect(nsmInflowFromFeesZat("testnet", 4_726_000, 250_000)).toBeNull();
    expect(nsmInflowFromFeesZat("mainnet", NU7_HEIGHT, 250_000)).toBe(150_000);
    expect(nsmInflowFromFeesZat("mainnet", NU7_HEIGHT - 1, 250_000)).toBe(0);
  });
});
