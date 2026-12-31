import { describe, expect, it } from "vitest";
import { fixtureDataSource } from "@/data/fixture-source";
import {
  EXCHANGES,
  groupMiners,
  type ExchangeAddressHoldings,
  type MinersOverview,
  type SupplyBreakdown,
} from "@/domain";
import {
  chartPreviewOf,
  exchangesPreview,
  halvingPricesPreview,
  largestPreview,
  miningPoolsPreview,
  shieldedPreview,
} from "../start-previews";

/** A card shows today's figures or its icon: never part of a ranking, never a stand-in value. */

const ZEC = 100_000_000;

const holdings = (zat: (i: number) => number | null): ExchangeAddressHoldings =>
  ({
    toHeight: 3_734_942,
    rows: EXCHANGES.map((exchange, i) => ({ address: `t${i}`, exchange, zat: zat(i) })),
  }) as unknown as ExchangeAddressHoldings;

describe("the exchanges card", () => {
  it("ranks the three largest at the block they were read at", () => {
    const preview = exchangesPreview(holdings((i) => (i + 1) * 1_000 * ZEC));
    expect(preview).toMatchObject({
      scope: "at block 3,734,942",
      note: "ZEC on labelled addresses",
    });
    if (preview?.form !== "bars") throw new Error("not bars");
    expect(preview.rows.map((r) => r.logo)).toEqual([...EXCHANGES].reverse().slice(0, 3));
    expect(preview.rows[0]).toMatchObject({
      value: `${EXCHANGES.length},000`,
      bar: 100,
    });
  });

  it("draws nothing when one balance is unknown: it could belong anywhere in the order", () => {
    expect(exchangesPreview(holdings((i) => (i === 5 ? null : ZEC)))).toBeNull();
    expect(exchangesPreview(null)).toBeNull();
  });
});

describe("the mining pools card", () => {
  it("draws nothing from a window with days still to compute", async () => {
    const whole = (await fixtureDataSource.getMinersOverview("30d"))!;
    const preview = miningPoolsPreview({ ...whole, daysComputed: whole.daysExpected });
    expect(preview).toMatchObject({ form: "bars", scope: "last 30 days" });
    if (preview?.form !== "bars") throw new Error("not bars");
    const { pools } = groupMiners(whole);
    expect(preview.rows.map((r) => r.name)).toEqual(pools.slice(0, 3).map((p) => p.pool.name));
    expect(preview.rows[0]).toMatchObject({
      value: `${((100 * pools[0]!.blocks) / whole.blocks).toFixed(1)}%`,
      bar: 100,
    });
    expect(preview.rows[1]!.bar).toBeCloseTo((100 * pools[1]!.blocks) / pools[0]!.blocks);
    const partial: MinersOverview = { ...whole, daysComputed: whole.daysExpected - 1 };
    expect(miningPoolsPreview(partial)).toBeNull();
    expect(miningPoolsPreview(null)).toBeNull();
  });
});

describe("the shielded card", () => {
  it("states the total and its share of circulating ZEC at one block", async () => {
    const supply = {
      ...(await fixtureDataSource.getSupplyBreakdown())!,
      height: 3_734_960,
      pools: [
        { pool: "transparent", balanceZat: 700 * ZEC },
        { pool: "ironwood", balanceZat: 200 * ZEC },
        { pool: "orchard", balanceZat: 100 * ZEC },
        // Neither shielded nor circulating.
        { pool: "lockbox", balanceZat: 1_000 * ZEC },
      ],
    } as SupplyBreakdown;
    expect(shieldedPreview(supply)).toEqual({
      form: "figure",
      scope: "at block 3,734,960",
      value: "300",
      pct: 30,
      note: "30.0% of circulating ZEC",
    });
  });

  it("draws nothing without a read, or with nothing to divide by", async () => {
    const supply = (await fixtureDataSource.getSupplyBreakdown())!;
    expect(shieldedPreview(null)).toBeNull();
    expect(shieldedPreview({ ...supply, pools: [] })).toBeNull();
  });
});

describe("the largest transactions card", () => {
  it("states exact amounts, and keeps equal ones as separate rows", () => {
    const at = Date.UTC(2026, 11, 24) / 1000;
    const preview = largestPreview([
      { txid: "a", zat: 20_807_674_056_525, timestamp: at },
      { txid: "b", zat: 20_807_674_056_525, timestamp: at },
    ]);
    if (preview?.form !== "pairs") throw new Error("not pairs");
    expect(preview.note).toBe("ZEC paid transparently");
    expect(preview.rows).toEqual([
      { name: "2026-12-24", value: "208,076.74056525" },
      { name: "2026-12-24", value: "208,076.74056525" },
    ]);
  });

  it("draws nothing for a failed read or an empty one", () => {
    expect(largestPreview(null)).toBeNull();
    expect(largestPreview([])).toBeNull();
  });
});

describe("the halving prices card", () => {
  it("draws every past halving, or none when a price is missing", async () => {
    const schedule = (await fixtureDataSource.getHalvingSchedule())!;
    const prices = { "2020-11-18": 63.1547, "2024-11-23": 48.8681 };
    const preview = halvingPricesPreview(schedule, prices);
    if (preview?.form !== "pairs") throw new Error("not pairs");
    expect(preview.rows).toEqual([
      { name: "2020-11-18", value: "$63.15" },
      { name: "2024-11-23", value: "$48.87" },
    ]);
    expect(halvingPricesPreview(schedule, { "2020-11-18": 63.1547 })).toBeNull();
    expect(halvingPricesPreview(schedule, null)).toBeNull();
    expect(halvingPricesPreview(null, prices)).toBeNull();
  });
});

describe("the pools chart card", () => {
  it("draws nothing without both the drawing and the year it starts", () => {
    expect(chartPreviewOf(null, "2016")).toBeNull();
    expect(chartPreviewOf({ kind: "stack", series: [] }, null)).toBeNull();
    expect(chartPreviewOf({ kind: "stack", series: [] }, "2016")?.scope).toBe("since 2016");
  });
});
