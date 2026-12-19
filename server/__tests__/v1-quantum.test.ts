import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import { API_GROUPS } from "@/api-catalogue";
import { V1_QUANTUM_PATH, buildQuantum, v1QuantumRoutes } from "../v1/quantum";

const read = getQuantumChainAnalytics();
const ALL_ENDPOINTS = API_GROUPS.flatMap((g) => g.endpoints);
const app = (load = async () => read) =>
  v1QuantumRoutes({ pool: {} as Pool, load, now: () => 1_797_700_260_000 });

describe("/v1/analytics/quantum", () => {
  it("serves the split, the history, the post-quantum coins and the cost", async () => {
    const res = await app().request(V1_QUANTUM_PATH);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
    expect(body.unknowns).toEqual({ "data.keyStatus.otherScripts.addresses": "nonexistent" });
    expect(body.data.keyShareHistory.points[0].keyOnChainShare.denominator).toBeGreaterThan(0);
    const k = body.data.keyStatus;
    expect(
      k.keyOnChain.value.zat +
        k.neverSpent.value.zat +
        k.otherScripts.value.zat +
        k.postQuantum.value.zat,
    ).toBe(k.transparentPool.zat);
    expect(k.keyOnChain.share.denominator).toBe(k.transparentPool.zat);
    expect(k.otherScripts.addresses).toBeNull();
    expect(body.data.keyShareHistory.recordingFrom).toBe("2026-12-18");
    expect(body.data.postQuantum.daysSinceNu8).toBe(3);
    expect(body.data.spendCost.sizeMultiple).toBe(33.5);
    expect(body.data.spendCost.transactions).toEqual({
      pct: 1.6941,
      numerator: 356,
      denominator: 21_014,
    });
  });

  it("labels what is not computed yet, never a zero", async () => {
    const res = await app(async () => ({
      keyStatus: null,
      keyShareHistory: [],
      postQuantum: null,
      spendCost: null,
    })).request(V1_QUANTUM_PATH);
    const body = await res.json();
    expect(body.coverage.status).toBe("partial");
    expect(body.data.keyStatus).toBeNull();
    expect(body.data.keyShareHistory).toEqual({ recordingFrom: null, points: [] });
    expect(body.unknowns).toEqual({
      "data.keyStatus": "unmeasured",
      "data.keyShareHistory.recordingFrom": "nonexistent",
      "data.postQuantum": "unmeasured",
      "data.spendCost": "unmeasured",
    });
    expect(body.coverage.notes).toContain("The key split has not been computed yet.");
    expect(body.coverage.notes).toContain("The index has not reached NU8's block yet.");
  });

  it("says when a part shows an earlier read", async () => {
    const res = await app(async () => ({ ...read, kept: ["postQuantum"] })).request(
      V1_QUANTUM_PATH,
    );
    const body = await res.json();
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes).toEqual([
      "The post-quantum coins could not be read just now; an earlier read is shown, at its own block.",
    ]);
  });

  it("labels an unread history and a comparison with no sample", async () => {
    const cost = read.spendCost!;
    const res = await app(async () => ({
      ...read,
      keyShareHistory: null,
      postQuantum: null,
      failed: ["keyShareHistory", "postQuantum"],
      spendCost: { ...cost, postQuantum: { spends: 0, medianBytes: null, medianFeeZat: null } },
    })).request(V1_QUANTUM_PATH);
    const body = await res.json();
    expect(body.data.keyShareHistory.points).toBeNull();
    expect(body.data.spendCost.sizeMultiple).toBeNull();
    expect(body.unknowns).toMatchObject({
      "data.keyShareHistory.points": "unmeasured",
      "data.keyShareHistory.recordingFrom": "unmeasured",
      // No post-quantum spend in the window: nothing to take a median of.
      "data.spendCost.postQuantum.medianBytes": "nonexistent",
      "data.spendCost.postQuantum.medianFee": "nonexistent",
      "data.spendCost.sizeMultiple": "nonexistent",
    });
    expect(body.coverage.notes).toEqual([
      "The daily record could not be read just now.",
      "The post-quantum coins could not be read just now.",
    ]);
    expect(body.data.keyStatus).not.toBeNull();
  });

  it("refuses an unknown parameter", async () => {
    expect((await app().request(`${V1_QUANTUM_PATH}?from=2026-01-01`)).status).toBe(400);
  });

  it("matches its documented example's shape", () => {
    const doc = ALL_ENDPOINTS.find((e) => e.path === V1_QUANTUM_PATH)!;
    const example = JSON.parse(doc.exampleResponse);
    const built = buildQuantum(read).data;
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(example.data)).toEqual(keys(built));
    expect(keys(example.data.keyStatus)).toEqual(keys(built.keyStatus!));
    expect(keys(example.data.spendCost)).toEqual(keys(built.spendCost!));
    expect(keys(example.data.postQuantum)).toEqual(keys(built.postQuantum!));
  });

  it("never calls a key exposed or at risk", () => {
    const doc = ALL_ENDPOINTS.find((e) => e.path === V1_QUANTUM_PATH)!;
    const text = JSON.stringify(doc) + JSON.stringify(buildQuantum(read));
    expect(text).not.toMatch(/\bat risk\b/i);
    expect(text).not.toMatch(/\bexposed\b/i);
  });
});
