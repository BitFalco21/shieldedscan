import { describe, expect, it } from "vitest";
import { getMempoolWaits } from "@/fixtures/mempool-waits";
import { higherFeeWasNoFaster, mempoolWaitLine } from "../mempool-waits";
import type { MempoolArrivals, MempoolWaitGroup, MempoolWaits } from "../mempool-waits";

const DAY = 86_400;
const NOW = Date.parse("2026-12-20T09:00:00Z") / 1000;
const base = getMempoolWaits(NOW);

/** Two tiers exactly alike, then one of them changed. */
function compare(
  high: Partial<MempoolWaitGroup> = {},
  over: { arrivals?: MempoolArrivals; low?: Partial<MempoolWaitGroup>; unknown?: number } = {},
): boolean {
  const same: MempoolWaitGroup = {
    transactions: 1_000,
    p10Seconds: 9,
    medianSeconds: 30,
    p90Seconds: 80,
    p99Seconds: 140,
    nextBlock: 600,
    withinTwoBlocks: 850,
  };
  const arrivals = { seen: 1_000, leftUnmined: 5, stillHeld: 0 };
  const w: MempoolWaits = {
    ...base,
    overall: { ...same, transactions: 2_000 },
    byFeeTier: {
      ...base.byFeeTier,
      "1000-4999": { ...same, ...over.low },
      "5000-plus": { ...same, ...high },
      unknown: { ...same, transactions: over.unknown ?? 0 },
    },
    arrivalsByFeeTier: {
      ...base.arrivalsByFeeTier,
      "1000-4999": arrivals,
      "5000-plus": over.arrivals ?? arrivals,
    },
  };
  return higherFeeWasNoFaster(w);
}

describe("higherFeeWasNoFaster", () => {
  it("is said up to each edge: a little ahead, or further behind", () => {
    expect(compare()).toBe(true);
    expect(compare({ medianSeconds: 28, p90Seconds: 75, nextBlock: 620 })).toBe(true);
    expect(compare({ medianSeconds: 35, p90Seconds: 90, nextBlock: 550 })).toBe(true);
    // As first measured in production.
    expect(
      compare(
        { medianSeconds: 34, p90Seconds: 81, nextBlock: 658 },
        { low: { medianSeconds: 33, p90Seconds: 80, nextBlock: 642 } },
      ),
    ).toBe(true);
    expect(compare({}, { arrivals: { seen: 1_000, leftUnmined: 20, stillHeld: 5 } })).toBe(true);
    expect(compare({}, { unknown: 100 })).toBe(true);
  });

  it.each([
    ["a faster median", { medianSeconds: 27 }, {}],
    ["a slower median", { medianSeconds: 36 }, {}],
    ["a faster slow tail", { p90Seconds: 74 }, {}],
    ["a slower slow tail", { p90Seconds: 91 }, {}],
    ["more in the next block", { nextBlock: 621 }, {}],
    ["fewer in the next block", { nextBlock: 549 }, {}],
    ["too few at the higher fee", { transactions: 999, nextBlock: 599 }, {}],
    ["too few at the lower fee", {}, { low: { transactions: 999, nextBlock: 599 } }],
    ["a percentile not stated", { medianSeconds: null }, {}],
    ["more left unmined", {}, { arrivals: { seen: 1_000, leftUnmined: 20, stillHeld: 6 } }],
    ["no arrivals counted", {}, { arrivals: { seen: 0, leftUnmined: 0, stillHeld: 0 } }],
    ["too many of unknown tier", {}, { unknown: 101 }],
  ])("is not said with %s", (_what, high, over) => {
    expect(compare(high, over)).toBe(false);
  });
});

describe("mempoolWaitLine", () => {
  it("states the week's median and 90th percentile", () => {
    expect(mempoolWaitLine(base, NOW)).toEqual({
      days: 7,
      medianSeconds: 33,
      p90Seconds: 80,
      noFaster: true,
    });
  });

  it("is absent unless all seven days are final", () => {
    expect(mempoolWaitLine({ ...base, daysFinal: 6 }, NOW)).toBeNull();
    expect(mempoolWaitLine({ ...base, from: "2026-12-14", daysFinal: 6 }, NOW)).toBeNull();
  });

  it("is absent when a figure cannot be stated", () => {
    for (const field of ["medianSeconds", "p90Seconds"] as const) {
      const overall = { ...base.overall, [field]: null };
      expect(mempoolWaitLine({ ...base, overall }, NOW)).toBeNull();
    }
  });

  it("stands one day late, then is dropped: an older week is not the last seven days", () => {
    expect(mempoolWaitLine(base, NOW + DAY)).not.toBeNull();
    expect(mempoolWaitLine(base, NOW + 2 * DAY)).toBeNull();
    expect(mempoolWaitLine(base, NOW - DAY)).toBeNull();
  });
});
