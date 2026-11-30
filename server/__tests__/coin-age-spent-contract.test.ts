import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { wokenWindow } from "@/domain/awakenings";
import { parseCoinAgeSpent } from "@/data/coin-age-spent-source";
import { getWokenSeries } from "@/fixtures/coin-age";
import { V1_COIN_AGE_SPENT_PATH, v1CoinAgeSpentRoutes } from "../v1/coin-age-spent";

/** The site's adapter reads back exactly what the route serves: one window, both sides of the wire. */
const app = v1CoinAgeSpentRoutes({
  pool: {} as Pool,
  now: () => 1_790_000_000_000,
  load: async () => getWokenSeries(),
  tip: async () => getWokenSeries().applied!.height,
});

describe("old coins spent, across the wire", () => {
  for (const asked of [
    { from: "2026-06-12", to: "2026-07-13", interval: "day" as const },
    { from: "2025-07-01", to: "2026-07-13", interval: "month" as const },
    { from: null, to: null, interval: "month" as const },
  ]) {
    it(`round-trips ${asked.interval} ${asked.from ?? "all"}`, async () => {
      const q = new URLSearchParams();
      if (asked.from) q.set("from", asked.from);
      if (asked.to) q.set("to", asked.to);
      q.set("interval", asked.interval);
      const res = await app.request(`${V1_COIN_AGE_SPENT_PATH}?${q}`);
      expect(res.status).toBe(200);
      const parsed = parseCoinAgeSpent(await res.json(), asked, 30);
      const direct = wokenWindow(getWokenSeries(), asked);
      expect({ ...parsed, notes: [] }).toEqual({ ...direct, notes: [], windowDays: 30 });
    });
  }

  it("refuses an answer to a different window", async () => {
    const res = await app.request(`${V1_COIN_AGE_SPENT_PATH}?interval=month`);
    const body = await res.json();
    expect(() =>
      parseCoinAgeSpent(body, { from: "2026-01-01", to: null, interval: "month" }, 30),
    ).toThrow(/different window/);
  });
});
