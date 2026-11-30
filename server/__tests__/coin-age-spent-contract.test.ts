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

  describe("refuses a malformed answer rather than rendering a hole", () => {
    const asked = { from: "2026-06-12", to: "2026-07-13", interval: "day" as const };
    const body = async () => {
      const q = `from=${asked.from}&to=${asked.to}&interval=day`;
      return (await (await app.request(`${V1_COIN_AGE_SPENT_PATH}?${q}`)).json()) as {
        data: Record<string, unknown> & {
          totals: { bands: { key: string }[] } | null;
          unspentOverOneYear: { bands: unknown[] };
        };
      };
    };

    it("a short list of unspent bands", async () => {
      const b = await body();
      b.data.unspentOverOneYear.bands.pop();
      expect(() => parseCoinAgeSpent(b, asked, 30)).toThrow(/unspentOverOneYear/);
    });

    it("a band this build does not know", async () => {
      const b = await body();
      b.data.totals!.bands[0]!.key = "1y3y";
      expect(() => parseCoinAgeSpent(b, asked, 30)).toThrow(/band 0/);
    });

    it("a counted that is neither null nor a span", async () => {
      const b = await body();
      b.data.counted = "2026-06-12";
      expect(() => parseCoinAgeSpent(b, asked, 30)).toThrow(/counted/);
    });

    it("but reads an explicit null total as not measured", async () => {
      const b = await body();
      b.data.totals = null;
      b.data.counted = null;
      expect(parseCoinAgeSpent(b, asked, 30).totals).toBeNull();
    });
  });

  it("refuses an answer to a different window", async () => {
    const res = await app.request(`${V1_COIN_AGE_SPENT_PATH}?interval=month`);
    const body = await res.json();
    expect(() =>
      parseCoinAgeSpent(body, { from: "2026-01-01", to: null, interval: "month" }, 30),
    ).toThrow(/different window/);
  });
});
