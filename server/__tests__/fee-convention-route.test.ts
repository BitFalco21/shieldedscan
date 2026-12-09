import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { FEE_CONVENTION_ERA_NOTES, PUBLISH_EXCESS_TOTALS } from "@/domain";
import type { FeeConventionTables } from "../fee-convention";
import { V1_FEE_CONVENTION_PATH, v1FeeConventionRoutes } from "../v1/fee-convention";

/**
 * `/v1/analytics/fee-convention` over injected tables: strict parameters, the echo, shares over
 * measured transactions with their denominators, a gap for a period with nothing measured, the
 * coverage notes, and the excess sums withheld while `PUBLISH_EXCESS_TOTALS` is false.
 */
const DAY = 86_400;
const d = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 1000;
const NOW = (d("2026-12-09") + 3600) * 1000;

function tables(): FeeConventionTables {
  const cell = (
    day: string,
    kind: "transparent" | "mixed" | "shielded",
    direction: string,
    bucket: FeeConventionTables["cells"][number]["bucket"],
    txs: number,
    fee = txs * 10_000,
  ) => ({
    day: d(day),
    kind,
    direction,
    bucket,
    txs,
    logicalActions: bucket === "unmeasured" ? 0 : txs * 2,
    feeZat: bucket === "unmeasured" ? 0 : fee,
    conventionZat: bucket === "unmeasured" ? 0 : txs * 10_000,
  });
  const days = ["2026-10-01", "2026-11-01", "2026-11-02"];
  return {
    cells: [
      cell("2026-10-01", "transparent", "", "unmeasured", 5),
      cell("2026-11-01", "transparent", "", "at-5000", 60),
      cell("2026-11-01", "transparent", "", "above-5000", 30, 30 * 10_000 + 777),
      cell("2026-11-01", "transparent", "", "at-1000", 10, 10 * 2_000),
      cell("2026-11-01", "transparent", "", "unmeasured", 3),
      cell("2026-11-02", "mixed", "shielding", "at-5000", 8),
      cell("2026-11-02", "mixed", "unshielding", "below-400", 2, 1),
    ],
    states: days.map((day, i) => ({
      day: d(day),
      computedAt: d(day) + 86_400 + 60,
      definitionVersion: 1,
      txs: 1,
      unmodelled: 0,
      inconsistent: i === 0 ? 5 : 0,
      pendingBytes: i === 1 ? 3 : 0,
      crossCheckMismatches: 0,
      noFee: 0,
    })),
    extremes: [
      {
        day: d("2026-11-01"),
        kind: "transparent",
        direction: "",
        maxExcessZat: 777,
        txid: "ab".repeat(32),
        count: 1,
      },
    ],
  };
}

const app = () =>
  v1FeeConventionRoutes({
    pool: {} as Pool,
    now: () => NOW,
    load: async () => ({ tables: tables(), chainFirstDay: d("2026-10-01") }),
  });
interface Share {
  pct: number;
  numerator: number;
  denominator: number;
}
interface Seg {
  txs: number;
  measured: number;
  unmeasured: number;
  buckets: Record<string, number>;
  atConvention: Share | null;
  belowConvention: Share | null;
  belowRelayFloor: Share | null;
  atZip2009: Share | null;
  byDirection: Record<string, Seg>;
}
interface Body {
  query: unknown;
  coverage: { status: string; notes: string[] };
  caveats: string[];
  data: {
    totals: { byKind: Record<string, Seg> };
    points: { periodStart: string; byKind: Record<string, Seg> }[];
  };
  unknowns: Record<string, string>;
}
const get = async (query: string) => {
  const res = await app().request(`${V1_FEE_CONVENTION_PATH}${query}`);
  return { status: res.status, body: (await res.json()) as Body };
};

describe("/v1/analytics/fee-convention", () => {
  it("echoes the query and refuses unknown or malformed parameters", async () => {
    const r = await get("?from=2026-11-01&to=2026-12-01&kind=transparent");
    expect(r.status).toBe(200);
    expect(r.body.query).toEqual({
      from: "2026-11-01",
      to: "2026-12-01",
      interval: "month",
      kind: "transparent",
    });
    expect((await get("?bogus=1")).status).toBe(400);
    expect((await get("?kind=coinbase")).status).toBe(400);
    expect((await get("?interval=day")).status).toBe(400); // day needs a bounded window
  });

  it("states shares over measured transactions, with unmeasured beside them", async () => {
    const { body } = await get("?from=2026-11-01&to=2026-12-01&kind=transparent");
    const t = body.data.totals.byKind.transparent!;
    expect(t).toMatchObject({ txs: 103, measured: 100, unmeasured: 3 });
    expect(t.buckets).toMatchObject({ at5000: 60, above5000: 30, at1000: 10 });
    expect(t.atConvention).toEqual({ pct: 60, numerator: 60, denominator: 100 });
    expect(t.belowConvention).toEqual({ pct: 10, numerator: 10, denominator: 100 });
    expect(t.atZip2009).toEqual({ pct: 10, numerator: 10, denominator: 100 });
    expect(body.data.totals.byKind.mixed).toBeUndefined();
  });

  it("splits mixed by direction", async () => {
    const { body } = await get("?from=2026-11-01&to=2026-12-01&kind=mixed");
    const m = body.data.totals.byKind.mixed!;
    expect(m.txs).toBe(10);
    expect(m.byDirection.shielding!.atConvention!.numerator).toBe(8);
    expect(m.byDirection.unshielding!.belowRelayFloor).toEqual({
      pct: 100,
      numerator: 2,
      denominator: 2,
    });
    expect(body.unknowns["data.totals.byKind.mixed.byDirection.indeterminate.atConvention"]).toBe(
      "nonexistent",
    );
  });

  it("a period with nothing measured states no share: a gap, never zero", async () => {
    const { body } = await get("?from=2026-10-01&to=2026-11-01&kind=transparent");
    const t = body.data.points[0]!.byKind.transparent!;
    expect(t).toMatchObject({ txs: 5, measured: 0, unmeasured: 5, atConvention: null });
    expect(body.unknowns["data.points.0.byKind.transparent.atConvention"]).toBe("unmeasured");
  });

  it("says in coverage what is pending or could not be checked, and carries the era caveats", async () => {
    const { body } = await get("?from=2026-10-01&to=2026-11-03");
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes.join(" ")).toMatch(/awaiting the node's bytes/);
    expect(body.coverage.notes.join(" ")).toMatch(/could not be checked/);
    expect(body.coverage.notes.join(" ")).toMatch(/not computed yet/);
    expect(body.caveats).toEqual([...FEE_CONVENTION_ERA_NOTES]);
    expect(body.caveats.join(" ")).toMatch(/3,590,000/);
  });

  it("counts a past day computed before it ended as not computed, and names fees not derived", async () => {
    const t = tables();
    const state = (day: string, over: Partial<FeeConventionTables["states"][number]>) => ({
      day: d(day),
      computedAt: d(day) + 86_400 + 60,
      definitionVersion: 1,
      txs: 1,
      unmodelled: 0,
      inconsistent: 0,
      pendingBytes: 0,
      crossCheckMismatches: 0,
      noFee: 0,
      ...over,
    });
    const request = async (states: FeeConventionTables["states"]) => {
      const res = await v1FeeConventionRoutes({
        pool: {} as Pool,
        now: () => NOW,
        load: async () => ({ tables: { ...t, states }, chainFirstDay: d("2026-11-01") }),
      }).request(`${V1_FEE_CONVENTION_PATH}?from=2026-11-01&to=2026-11-03`);
      return (await res.json()) as Body;
    };
    const whole = await request([state("2026-11-01", {}), state("2026-11-02", {})]);
    expect(whole.coverage).toEqual({ status: "complete", notes: [] });
    expect(whole.data.totals.byKind.mixed!.txs).toBe(10);
    // 2026-11-02 last computed at 01:00 that day: part of the day, not the day.
    const stale = await request([
      state("2026-11-01", { noFee: 2 }),
      state("2026-11-02", { computedAt: d("2026-11-02") + 3_600 }),
    ]);
    expect(stale.coverage.status).toBe("partial");
    expect(stale.coverage.notes.join(" ")).toMatch(
      /1 day\(s\) in this window are not computed yet/,
    );
    expect(stale.coverage.notes.join(" ")).toMatch(/fee could not be derived/);
    // Counted "not computed", so none of its partial cells enter a point or a total.
    expect(stale.data.totals.byKind.mixed!.txs).toBe(0);
    expect(stale.data.points.map((p) => p.periodStart)).not.toContain("2026-11-02");
  });

  it("publishes no ZEC sums above or below the convention while the switch is off", async () => {
    expect(PUBLISH_EXCESS_TOTALS).toBe(false);
    const { body } = await get("?from=2026-11-01&to=2026-12-01");
    const text = JSON.stringify(body);
    for (const key of ["paidAboveConvention", "paidBelowConvention", "largestAboveConvention"]) {
      expect(text).not.toContain(key);
    }
    // No zatoshi sum of fees or of the convention in any segment.
    expect(text).not.toMatch(/"(?:fee|convention)":\{"zat"/);
    expect(text).not.toContain("ab".repeat(32));
  });

  it("ranks periods with the shared shape parameters", async () => {
    const { status, body } = await get(
      "?from=2026-10-01&to=2026-11-03&interval=day&kind=transparent&sort=byKind.transparent.txs&top=1",
    );
    expect(status).toBe(200);
    expect(body.data.points).toHaveLength(1);
    expect(body.data.points[0]!.periodStart).toBe("2026-11-01");
  });

  it("files days by UTC", async () => {
    const { body } = await get("?from=2026-11-01&to=2026-11-03&interval=day");
    expect(body.data.points.map((p: { periodStart: string }) => p.periodStart)).toEqual([
      "2026-11-01",
      "2026-11-02",
    ]);
    void DAY;
  });
});
