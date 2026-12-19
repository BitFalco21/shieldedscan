import { describe, expect, it } from "vitest";
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import {
  PQ_HOURLY_DAYS,
  daysSinceNu8,
  keyOnChainSharePct,
  keyStatusReconciles,
  keyStatusShown,
  pqBalanceSteps,
  spendSizeExtraBytes,
  spendSizeMultiple,
} from "../quantum-chain";

const fixture = getQuantumChainAnalytics();
const status = fixture.keyStatus!;

describe("the key split", () => {
  it("adds up to the pool, and a part off by one zatoshi does not", () => {
    expect(keyStatusReconciles(status)).toBe(true);
    expect(
      keyStatusReconciles({
        ...status,
        otherScripts: { zat: status.otherScripts.zat + 1, addresses: null },
      }),
    ).toBe(false);
    expect(keyStatusReconciles({ ...status, otherScripts: { zat: -1, addresses: null } })).toBe(
      false,
    );
  });

  it("shows whole ZEC that add up to the total line, and each share at its own rounding", () => {
    const shown = keyStatusShown(status);
    expect(shown.parts.reduce((s, p) => s + p.wholeZec, 0)).toBe(shown.totalWholeZec);
    expect(shown.parts.map((p) => p.hundredths)).toEqual([5_554, 4_446, 1, 0]);
    expect(shown.parts.map((p) => p.id)).toEqual([
      "keyOnChain",
      "neverSpent",
      "otherScripts",
      "postQuantum",
    ]);
    expect(keyOnChainSharePct(status)).toBeCloseTo(55.5358, 3);
  });
});

describe("post-quantum steps", () => {
  const nu8 = 1_797_478_390;
  it("is hourly under two weeks, carries quiet hours forward and ends on the balance", () => {
    const { grain, points } = pqBalanceSteps(
      [
        { hour: 1_797_476_400, deltaZat: 10 },
        { hour: 1_797_476_400 + 7_200, deltaZat: -4 },
      ],
      nu8,
      nu8 + 4 * 3_600,
    );
    expect(grain).toBe("hour");
    expect(points.map((p) => p.balanceZat)).toEqual([10, 10, 6, 6, 6]);
  });

  it("is daily closes once NU8 is two weeks old", () => {
    const { grain, points } = pqBalanceSteps(
      [{ hour: 1_797_476_400, deltaZat: 5 }],
      nu8,
      nu8 + PQ_HOURLY_DAYS * 86_400,
    );
    expect(grain).toBe("day");
    expect(points.every((p) => p.at % 86_400 === 0)).toBe(true);
    expect(points.at(-1)?.balanceZat).toBe(5);
  });

  it("the fixture's steps end on its balance", () => {
    const pq = fixture.postQuantum!;
    expect(pq.points.at(-1)?.balanceZat).toBe(pq.balanceZat);
  });

  it("counts NU8's day as day 1", () => {
    expect(daysSinceNu8(nu8, nu8)).toBe(1);
    expect(daysSinceNu8(nu8, 1_797_700_007)).toBe(3);
  });
});

describe("the spend cost", () => {
  it("compares the medians", () => {
    const cost = fixture.spendCost!;
    expect(spendSizeMultiple(cost)).toBeCloseTo(33.475, 3);
    expect(spendSizeExtraBytes(cost)).toBe(7_794);
    expect(
      spendSizeMultiple({ ...cost, legacy: { ...cost.legacy, medianBytes: null } }),
    ).toBeNull();
  });
});
