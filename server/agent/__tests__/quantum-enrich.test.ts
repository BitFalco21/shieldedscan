import { describe, expect, it } from "vitest";
import { QUANTUM_HISTORY_DAYS, QUANTUM_PQ_POINTS, enrichQuantum } from "../tools/enrich";

describe("enrichQuantum", () => {
  it("keeps the newest steps and days, says how many there were, and dates each step in UTC", () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ at: 1_797_476_400 + i * 3_600 }));
    const days = Array.from({ length: 120 }, (_, i) => ({ day: `d${i}` }));
    const out = enrichQuantum({
      data: {
        postQuantum: { points, balance: { zat: 1 }, fundedAddresses: 2, spends: 3 },
        keyShareHistory: { points: days },
      },
    }) as {
      data: {
        postQuantum: { points: { atUtc: string }[]; pointsShown: number; pointsTotal: number };
        keyShareHistory: { points: unknown[]; pointsShown: number; pointsTotal: number };
      };
    };
    expect(out.data.postQuantum.pointsShown).toBe(QUANTUM_PQ_POINTS);
    // The tip's totals are /v1/post-quantum's on the same facet: one current figure per turn.
    expect(Object.keys(out.data.postQuantum)).not.toContain("balance");
    expect(Object.keys(out.data.postQuantum)).not.toContain("spends");
    expect(out.data.postQuantum.pointsTotal).toBe(100);
    expect(out.data.postQuantum.points.at(-1)?.atUtc).toBe(
      new Date((1_797_476_400 + 99 * 3_600) * 1000).toISOString(),
    );
    expect(out.data.keyShareHistory.pointsShown).toBe(QUANTUM_HISTORY_DAYS);
    expect(out.data.keyShareHistory.pointsTotal).toBe(120);
  });

  it("leaves a part that could not be read alone", () => {
    expect(
      enrichQuantum({ data: { postQuantum: null, keyShareHistory: { points: null } } }),
    ).toEqual({ data: { postQuantum: null, keyShareHistory: { points: null } } });
  });
});
