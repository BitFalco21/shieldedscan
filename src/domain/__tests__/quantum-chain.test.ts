import { describe, expect, it } from "vitest";
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import {
  PQ_HOURLY_DAYS,
  daysSinceNu8,
  keyOnChainSharePct,
  keyStatusReconciles,
  keyStatusShown,
  keyOnChainShareFloorPct,
  keyShareDaysFilled,
  pqBalanceSteps,
  pqBucketClose,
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
    expect(
      keyOnChainShareFloorPct({
        ...status,
        keyOnChain: { zat: 5_559, addresses: 1 },
        transparentPoolZat: 10_000,
      }),
    ).toBe(55.5);
  });

  it("fills the days no read was stored with nothing, so a line never crosses them", () => {
    const d = (day: string) => ({ day, height: 1, keyOnChainZat: 1, transparentPoolZat: 2 });
    expect(
      keyShareDaysFilled([d("2026-12-30"), d("2027-01-02")]).map((x) => [x.day, x.record !== null]),
    ).toEqual([
      ["2026-12-30", true],
      ["2026-12-31", false],
      ["2027-01-01", false],
      ["2027-01-02", true],
    ]);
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

  it("keeps a delta stamped past the tip or before NU8 in range, so the steps end on the balance", () => {
    const until = nu8 + 3 * 3_600;
    const { points } = pqBalanceSteps(
      [
        { hour: 1_797_476_400 - 3_600, deltaZat: 20 },
        { hour: 1_797_476_400, deltaZat: 80 },
        { hour: until + 7_200, deltaZat: 50 },
      ],
      nu8,
      until,
    );
    expect(points[0]?.balanceZat).toBe(100);
    expect(points.at(-1)?.balanceZat).toBe(150);
  });

  it("labels a step by when its balance was read, never before NU8", () => {
    const first = Math.floor(nu8 / 3_600) * 3_600;
    expect(pqBucketClose(first, "hour", nu8 + 10_000)).toBe(first + 3_600);
    expect(pqBucketClose(first, "hour", first + 600)).toBe(first + 600);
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
