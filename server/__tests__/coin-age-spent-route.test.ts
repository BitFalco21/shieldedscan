import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { WOKEN_BAND_KEYS } from "@/domain/awakenings";
import type { WokenSeries } from "@/domain/awakenings";
import { COIN_AGE_STALE_BLOCKS } from "../v1/coin-age";
import { V1_COIN_AGE_SPENT_PATH, v1CoinAgeSpentRoutes } from "../v1/coin-age-spent";

/** `/v1/analytics/coin-age/spent`'s arithmetic and HTTP contract, without a database. */

const ZEC = 100_000_000;

/** Days 2026-01-29 .. 2026-03-03, the watermark on 2026-03-03 (still filling). */
function series(over: Partial<WokenSeries> = {}): WokenSeries {
  const days: WokenSeries["days"] = [];
  for (
    let t = Date.UTC(2026, 0, 29), h = 100;
    t <= Date.UTC(2026, 2, 3);
    t += 86_400_000, h += 10
  ) {
    days.push({ day: new Date(t).toISOString().slice(0, 10), lastHeight: h });
  }
  return {
    days,
    rows: [
      { day: "2026-01-30", band: "1y2y", valueZat: 5 * ZEC, outputs: 2 },
      { day: "2026-02-10", band: "5y", valueZat: 7 * ZEC, outputs: 1 },
      { day: "2026-02-10", band: "1y2y", valueZat: 1 * ZEC, outputs: 1 },
      { day: "2026-03-02", band: "3y5y", valueZat: 3 * ZEC, outputs: 1 },
      // The watermark's own day is still filling and never counts.
      { day: "2026-03-03", band: "2y3y", valueZat: 9 * ZEC, outputs: 1 },
    ],
    applied: { height: 440, day: "2026-03-03" },
    latest: [
      { key: "lt1w", valueZat: 50 * ZEC, outputs: 5 },
      { key: "6m1y", valueZat: 30 * ZEC, outputs: 3 },
      { key: "1y2y", valueZat: 15 * ZEC, outputs: 2 },
      { key: "5y", valueZat: 5 * ZEC, outputs: 1 },
    ] as WokenSeries["latest"],
    ...over,
  };
}

interface Point {
  periodStart: string;
  from?: string;
  through?: string;
  value: { zat: number };
  outputs: number;
  bands: { key: string; value: { zat: number }; outputs: number }[];
}
interface Body {
  query: Record<string, string | null>;
  coverage: { status: string; notes: string[] };
  data: {
    interval: string;
    bands: { key: string }[];
    counted: { from: string; to: string } | null;
    totals: Omit<Point, "periodStart"> | null;
    points: Point[];
    unspentOverOneYear: {
      asOf: string;
      height: number;
      value: { zat: number };
      share: { pct: number; numerator: number; denominator: number };
    } | null;
  };
  unknowns: Record<string, string>;
}

const get = async (q: string, s = series(), tip: number | null = 450) => {
  const app = v1CoinAgeSpentRoutes({
    pool: {} as Pool,
    now: () => 1_790_000_000_000,
    load: async () => s,
    tip: async () => tip,
  });
  const res = await app.request(`${V1_COIN_AGE_SPENT_PATH}${q}`);
  return { status: res.status, body: (await res.json()) as Body };
};

const zatOf = (p: Omit<Point, "periodStart"> | null, key: string) =>
  p!.bands.find((b) => b.key === key)!.value.zat;

describe("/v1/analytics/coin-age/spent", () => {
  it("sums each band by day, zero-fills quiet days and never counts the watermark's day", async () => {
    const { status, body } = await get("?from=2026-02-08&to=2026-03-05&interval=day");
    expect(status).toBe(200);
    expect(body.data.bands.map((b) => b.key)).toEqual([...WOKEN_BAND_KEYS]);
    expect(body.data.counted).toEqual({ from: "2026-02-08", to: "2026-03-02" });
    expect(body.data.points).toHaveLength(23);
    const feb10 = body.data.points.find((p) => p.periodStart === "2026-02-10")!;
    expect(feb10.value.zat).toBe(8 * ZEC);
    expect(zatOf(feb10, "5y")).toBe(7 * ZEC);
    expect(body.data.points.find((p) => p.periodStart === "2026-02-11")!.value.zat).toBe(0);
    expect(body.data.totals!.value.zat).toBe(11 * ZEC);
    expect(body.data.totals!.outputs).toBe(3);
    expect(body.coverage.notes.join(" ")).toMatch(/Counted through 2026-03-02/);
  });

  it("marks a month the window cuts with the days it counts", async () => {
    const { body } = await get("?from=2026-01-30&interval=month");
    expect(body.data.points.map((p) => p.periodStart)).toEqual([
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
    ]);
    expect(body.data.points[0]).toMatchObject({ from: "2026-01-30" });
    expect(body.data.points[0]!.through).toBeUndefined();
    expect(body.data.points[2]).toMatchObject({ through: "2026-03-02" });
    expect(body.data.points[1]!.from).toBeUndefined();
    expect(body.data.totals!.value.zat).toBe(16 * ZEC);
  });

  it("states the old unspent value against everything unspent, at the table's own block", async () => {
    const { body } = await get("?interval=month");
    expect(body.data.unspentOverOneYear).toMatchObject({
      asOf: "2026-03-03",
      height: 440,
      value: { zat: 20 * ZEC },
      share: { pct: 20, numerator: 20 * ZEC, denominator: 100 * ZEC },
    });
  });

  it("says when the table has fallen behind the tip, and never fabricates before it has a day", async () => {
    const behind = await get("?interval=month", series(), 440 + COIN_AGE_STALE_BLOCKS + 1);
    expect(behind.body.coverage.notes.join(" ")).toMatch(/fallen behind/);
    const empty = await get(
      "?interval=month",
      series({ applied: null, days: [], rows: [], latest: null }),
    );
    expect(empty.status).toBe(200);
    expect(empty.body.data.counted).toBeNull();
    expect(empty.body.data.unspentOverOneYear).toBeNull();
    expect(empty.body.unknowns["data.unspentOverOneYear"]).toBe("unmeasured");
  });

  it("states no figure, never zero, for a window no whole day of which is counted yet", async () => {
    // 2026-03-03 is the watermark's own day: still filling.
    const { body } = await get("?from=2026-03-03&to=2026-03-04&interval=day");
    expect(body.data.counted).toBeNull();
    expect(body.data.totals).toBeNull();
    expect(body.unknowns["data.totals"]).toBe("unmeasured");
    // A window wholly before the chain began is a real zero.
    const before = await get("?from=2015-01-01&to=2015-02-01&interval=day");
    expect(before.body.data.totals!.value.zat).toBe(0);
    expect(before.body.unknowns["data.totals"]).toBeUndefined();
  });

  it("refuses an unknown parameter and a day series with no window", async () => {
    expect((await get("?bogus=1")).status).toBe(400);
    expect((await get("?interval=day")).status).toBe(400);
    expect((await get("?interval=week")).status).toBe(400);
  });
});
