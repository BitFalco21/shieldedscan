import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { MonthEnd } from "../past-balances";
import { v1RichListMonthsRoutes } from "../v1/rich-list-months";

/** The month-end rich lists over injected rows: windows, gaps, shares, and what is refused. */
const NOW = Date.UTC(2026, 8, 10);
const ZEC = 100_000_000;

const month = (m: string, addresses = [5, 4, 3, 2, 1, 1, 0]): MonthEnd => ({
  month: m,
  height: 3_000_000,
  unattributedZat: 7,
  bands: addresses.map((n, i) => ({
    fromZat: i === 0 ? 0 : 10 ** (i - 1) * ZEC,
    addresses: n,
    totalZat: n * ZEC,
  })),
  topZat: [
    { count: 10, totalZat: 4 * ZEC },
    { count: 100, totalZat: 16 * ZEC },
    { count: 1000, totalZat: 16 * ZEC },
  ],
});

async function get(path: string, stored: string[]) {
  const asked: unknown[] = [];
  const app = v1RichListMonthsRoutes({
    pool: {} as Pool,
    now: () => NOW,
    monthEnds: async (_p, from, to) => {
      asked.push([from, to]);
      return stored.filter((m) => m >= from && m < to).map((m) => month(m));
    },
    monthTop: async (_p, m, after, limit) => {
      asked.push([m, after, limit]);
      return [{ rank: after + 1, address: "t1a", balanceZat: 3 * ZEC }];
    },
  });
  const res = await app.request(path);
  return {
    status: res.status,
    cache: res.headers.get("cache-control"),
    body: await res.json(),
    asked,
  };
}

describe("/v1/rich-list/months", () => {
  it("counts holders at each amount or more, and shares of what they held", async () => {
    const { body } = await get("/v1/rich-list/months?from=2026-07-01&to=2026-08-01", [
      "2026-07-01",
    ]);
    const [p] = body.data.points;
    expect(p).toMatchObject({ month: "2026-07", addresses: 16, unattributed: { zat: 7 } });
    expect(p.held.zat).toBe(16 * ZEC);
    expect(p.atLeast).toEqual([
      { zec: 1, addresses: 11 },
      { zec: 10, addresses: 7 },
      { zec: 100, addresses: 4 },
      { zec: 1_000, addresses: 2 },
      { zec: 10_000, addresses: 1 },
      { zec: 100_000, addresses: 0 },
    ]);
    expect(p.top[0].share).toEqual({ pct: 25, numerator: 4 * ZEC, denominator: 16 * ZEC });
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
  });

  it("stops at the last finished month and names one it has not computed", async () => {
    const { body, asked, cache } = await get("/v1/rich-list/months?from=2026-06-01", [
      "2026-06-01",
      "2026-07-01",
    ]);
    expect(asked).toEqual([["2026-06-01", "2026-09-01"]]);
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes[0]).toBe("Not held: 2026-08.");
    expect(body.coverage.notes[1]).toMatch(/current month is not over/);
    expect(cache).toContain("max-age=300, s-maxage=300");
  });

  it("takes in the month a window ends inside, and is partial past the last finished one", async () => {
    const stored = ["2026-07-01", "2026-08-01"];
    const inside = await get("/v1/rich-list/months?from=2026-07-10&to=2026-08-02", stored);
    expect(inside.asked).toEqual([["2026-07-01", "2026-09-01"]]);
    expect(inside.body.data.points).toHaveLength(2);
    expect(inside.body.coverage).toEqual({ status: "complete", notes: [] });
    const edge = await get("/v1/rich-list/months?from=2026-07-10&to=2026-08-01", stored);
    expect(edge.asked).toEqual([["2026-07-01", "2026-08-01"]]);
    const current = await get("/v1/rich-list/months?from=2026-08-01&to=2026-09-05", stored);
    expect(current.asked).toEqual([["2026-08-01", "2026-09-01"]]);
    expect(current.body.coverage.status).toBe("partial");
    for (const from of ["2026-09-01", "2027-06-01"]) {
      const none = await get(`/v1/rich-list/months?from=${from}`, stored);
      expect(none.body.data.points, from).toEqual([]);
      expect(none.body.coverage.status, from).toBe("partial");
    }
  });

  it("starts with the chain's first month", async () => {
    expect((await get("/v1/rich-list/months?from=2010-01-01&to=2017-01-01", [])).asked).toEqual([
      ["2016-10-01", "2017-01-01"],
    ]);
  });
});

describe("/v1/rich-list/months/{month}", () => {
  it("lists the holders of one month from any rank", async () => {
    const { body, asked } = await get("/v1/rich-list/months/2026-07?after=10&limit=5", [
      "2026-07-01",
    ]);
    expect(asked[1]).toEqual(["2026-07-01", 10, 5]);
    expect(body.data.items).toEqual([
      { rank: 11, address: "t1a", balance: { zat: 3 * ZEC, zec: "3.00000000" } },
    ]);
    expect(body.data.bands).toHaveLength(7);
  });

  it("calls a month it has not computed unmeasured, never empty", async () => {
    const { body } = await get("/v1/rich-list/months/2026-08", []);
    expect(body.data).toBeNull();
    expect(body.unknowns).toEqual({ data: "unmeasured" });
  });

  it("refuses the current month, one before the chain, and a bad page", async () => {
    for (const p of [
      "2026-09",
      "2016-09",
      "2026-13",
      "2026-07?limit=0",
      "2026-07?limit=101",
      "2026-07?after=1000",
      "2026-07?page=2",
    ]) {
      expect((await get(`/v1/rich-list/months/${p}`, ["2026-07-01"])).status, p).toBe(400);
    }
  });
});
