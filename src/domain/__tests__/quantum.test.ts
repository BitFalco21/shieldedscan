import { describe, expect, it } from "vitest";
import {
  apportion,
  ironwoodShareSeries,
  NU7,
  quantumSupply,
  type SupplyBreakdown,
  type SupplyDayPoint,
} from "@/domain";

const ZEC = 100_000_000;

/** Mainnet past NU7, with balances that do not divide evenly into whole ZEC or tenths. */
function supplyAt(height: number, nsmZat: number | null = 402 * ZEC): SupplyBreakdown {
  return {
    height,
    nsmZat,
    pools: [
      { pool: "transparent", balanceZat: 12_129_822 * ZEC + 66_000_000 },
      { pool: "lockbox", balanceZat: 80_427 * ZEC + 12_345 },
      { pool: "sprout", balanceZat: 12_224 * ZEC + 49_000_000 },
      { pool: "sapling", balanceZat: 256_375 * ZEC + 60_000_000 },
      { pool: "orchard", balanceZat: 312_540 * ZEC + 45_000_000 },
      { pool: "ironwood", balanceZat: 4_284_686 * ZEC + 10_000_000 },
    ],
  };
}

describe("apportion", () => {
  it("returns whole parts that add up to the target exactly", () => {
    const parts = apportion([1, 1, 1], 100);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
  });

  it("keeps every part within one of its exact quota", () => {
    const weights = [
      4_284_686 * ZEC + 10_000_000,
      568_916 * ZEC + 5_000_000,
      12_129_822 * ZEC + 66_000_000,
    ];
    const total = weights.reduce((a, b) => a + b, 0);
    for (const target of [1000, Math.round(total / ZEC), 7, 1]) {
      const parts = apportion(weights, target);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(target);
      parts.forEach((p, i) => {
        const quota = (weights[i]! * target) / total;
        expect(Math.abs(p - quota)).toBeLessThan(1);
      });
    }
  });

  it("gives a tie to the larger weight, then the earlier part", () => {
    expect(apportion([1, 1], 1)).toEqual([1, 0]);
    expect(apportion([2, 2, 4], 1)).toEqual([0, 0, 1]);
  });

  it("is exact beyond a double's integers", () => {
    const big = 2_100_000_000_000_000;
    expect(apportion([big, big - 1, 1], 1000).reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it("returns zeros for nothing to divide, and refuses bad input", () => {
    expect(apportion([0, 0], 10)).toEqual([0, 0]);
    expect(() => apportion([1.5], 10)).toThrow(RangeError);
    expect(() => apportion([1], -1)).toThrow(RangeError);
  });
});

describe("quantumSupply", () => {
  const nu7 = NU7.activationHeight.mainnet!;

  it("partitions circulating supply after NU7 into Ironwood, Orchard + Sapling and transparent", () => {
    const q = quantumSupply(supplyAt(nu7 + 100), "mainnet")!;
    expect(q).not.toBeNull();
    expect(q.sproutSpendable).toBe(false);
    expect(q.parts.map((p) => p.id)).toEqual(["ironwood", "orchard-sapling", "transparent"]);
    expect(q.parts.reduce((s, p) => s + p.zat, 0)).toBe(q.circulatingZat);
    expect(q.parts.reduce((s, p) => s + p.wholeZec, 0)).toBe(q.circulatingWholeZec);
    expect(q.parts.reduce((s, p) => s + p.tenths, 0)).toBe(1000);
    const os = q.parts.find((p) => p.id === "orchard-sapling")!;
    expect(q.orchardWholeZec + q.saplingWholeZec).toBe(os.wholeZec);
  });

  it("names what circulating leaves out: the lockbox, the NSM balance and, from NU7, Sprout", () => {
    const q = quantumSupply(supplyAt(nu7), "mainnet")!;
    expect(q.lockboxZat).toBe(80_427 * ZEC + 12_345);
    expect(q.nsmZat).toBe(402 * ZEC);
    expect(q.sproutZat).toBe(12_224 * ZEC + 49_000_000);
    expect(q.circulatingZat).toBe(q.parts.reduce((sum, p) => sum + p.zat, 0));
  });

  it("keeps Sprout in the partition while it is still spendable, before NU7", () => {
    const q = quantumSupply(supplyAt(nu7 - 1), "mainnet")!;
    expect(q.sproutSpendable).toBe(true);
    expect(q.parts.map((p) => p.id)).toEqual([
      "ironwood",
      "orchard-sapling",
      "sprout",
      "transparent",
    ]);
    expect(q.parts.reduce((s, p) => s + p.zat, 0)).toBe(q.circulatingZat);
  });

  it("computes Ironwood's share of Ironwood + Orchard + Sapling", () => {
    const q = quantumSupply(supplyAt(nu7 + 1), "mainnet")!;
    const ios = q.ironwoodZat + q.orchardZat + q.saplingZat;
    expect(q.ironwoodShareOfIosPct).toBeCloseTo((q.ironwoodZat / ios) * 100, 10);
  });

  it("is null when a pool it needs was not read, never a smaller whole", () => {
    const s = supplyAt(nu7 + 1);
    expect(
      quantumSupply({ ...s, pools: s.pools.filter((p) => p.pool !== "orchard") }, "mainnet"),
    ).toBeNull();
  });

  it("is null, never a throw, when a balance is negative or fractional", () => {
    const s = supplyAt(nu7 + 1);
    const withPool = (pool: string, balanceZat: number): SupplyBreakdown => ({
      ...s,
      pools: s.pools.map((p) => (p.pool === pool ? { ...p, balanceZat } : p)),
    });
    expect(quantumSupply(withPool("orchard", -1 * ZEC), "mainnet")).toBeNull();
    expect(quantumSupply(withPool("ironwood", 4_284_686 * ZEC + 0.5), "mainnet")).toBeNull();
    expect(quantumSupply(withPool("lockbox", -12_345), "mainnet")).toBeNull();
  });

  it("keeps an unreported NSM balance unknown after NU7", () => {
    expect(quantumSupply(supplyAt(nu7 + 1, null), "mainnet")!.nsmZat).toBeNull();
  });
});

describe("ironwoodShareSeries", () => {
  const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 1000;
  const point = (d: string, ironwood: number | null, orchard: number | null): SupplyDayPoint => ({
    timestamp: day(d),
    transparentZat: 1,
    sproutZat: 1,
    saplingZat: 25,
    orchardZat: orchard,
    ironwoodZat: ironwood,
    lockboxZat: 1,
  });

  it("starts at NU6.3's close and drops today", () => {
    const series = ironwoodShareSeries(
      [
        point("2026-07-27", null, 75),
        point("2026-07-28", 25, 50),
        point("2026-07-29", 50, 25),
        point("2026-07-30", 60, 15),
      ],
      day("2026-07-30") + 3600,
    );
    expect(series.map((p) => p.timestamp)).toEqual([day("2026-07-28"), day("2026-07-29")]);
    expect(series.map((p) => p.pct)).toEqual([25, 50]);
  });

  it("draws nothing before NU6.3, whatever an earlier row holds", () => {
    const series = ironwoodShareSeries([point("2026-07-11", 5, 50)], day("2026-08-01"));
    expect(series).toEqual([]);
  });

  it("leaves a gap where a term was not read", () => {
    const series = ironwoodShareSeries(
      [point("2026-07-28", 25, 50), point("2026-07-29", 30, null)],
      day("2026-08-01"),
    );
    expect(series[1]!.pct).toBeNull();
  });
});
