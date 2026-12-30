import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type { OrphanRateSeries, ReorgWeekSeries } from "@/domain";
import { MemoryStorePort } from "../crosschain-store";
import type { ReorgHistoryReader } from "../v1/reorg-history";
import { v1Routes } from "../v1/routes";

/**
 * `/v1/reorgs/summary` with the orphan rate and weekly counts beside it: what each null means,
 * which spans are partial, and that neither read can cost the counts the route always served.
 */

const DAY = 86_400;
const TODAY = Date.UTC(2026, 10, 9) / 1000;
/** Friday 2026-11-06 06:00: inside the ISO week of Monday 2 November. */
const SINCE = TODAY - 3 * DAY + 6 * 3_600;
const NOW = TODAY + 12 * 3_600;

const corePool = (deepest: number | null = 2) =>
  ({
    query: async (sql: string) =>
      sql.includes("FROM reorg_observation")
        ? { rows: [{ observing_since: SINCE }] }
        : { rows: [{ observed: deepest === null ? 0 : 3, deepest }] },
  }) as unknown as Pool;

const rate = (over: Partial<OrphanRateSeries> = {}): OrphanRateSeries => ({
  observingSince: SINCE,
  asOf: NOW,
  upgrade: { name: "NU7", height: 2000, activatedAt: null },
  days: [
    { timestamp: TODAY - DAY, orphans: 1, blocks: 1150, partial: false },
    { timestamp: TODAY, orphans: 0, blocks: 0, partial: true },
  ],
  windows: [
    { key: "24h", orphans: 1, blocks: 1150, firstBlockAt: NOW - DAY + 60, lastBlockAt: NOW - 5 },
    { key: "7d", orphans: 2, blocks: 4000, firstBlockAt: SINCE, lastBlockAt: NOW - 5 },
    { key: "30d", orphans: 2, blocks: 4000, firstBlockAt: SINCE, lastBlockAt: NOW - 5 },
    { key: "before-upgrade", orphans: 2, blocks: 4000, firstBlockAt: SINCE, lastBlockAt: NOW - 5 },
    { key: "since-upgrade", orphans: 0, blocks: 0, firstBlockAt: null, lastBlockAt: null },
  ],
  ...over,
});

const weeks = (): ReorgWeekSeries & { asOf: number } => ({
  observingSince: SINCE,
  asOf: NOW,
  weeks: [
    { timestamp: TODAY - 7 * DAY, reorgs: 3, deepest: 2 },
    { timestamp: TODAY, reorgs: 0, deepest: 0 },
  ],
});

const reader = (over: Partial<ReorgHistoryReader> = {}): ReorgHistoryReader => ({
  orphanRate: async () => rate(),
  weeks: async () => weeks(),
  ...over,
});

const app = (reorgHistory?: ReorgHistoryReader, pool = corePool()) =>
  v1Routes({
    store: new MemoryStorePort(),
    enabledProtocols: {},
    pool,
    ...(reorgHistory ? { reorgHistory } : {}),
  });

const TODAYS_FIELDS = ["scope", "observedCount", "deepestDepth", "asOf"];

describe("/v1/reorgs/summary", () => {
  it("adds the orphan rate with its own time, both counts and what each span leaves out", async () => {
    const res = await app(reader()).request("/v1/reorgs/summary");
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.orphanRate.asOf).toBe(NOW);
    expect(body.orphanRate.upgrade).toEqual({ name: "NU7", height: 2000, activatedAt: null });
    expect(body.unknowns["orphanRate.upgrade.activatedAt"]).toBe("nonexistent");
    expect(body.orphanRate.windows[0]).toEqual({
      window: "24h",
      ratePct: 0.087,
      orphans: 1,
      blocks: 1150,
      firstBlockAt: NOW - DAY + 60,
      lastBlockAt: NOW - 5,
      partial: false,
    });
    // Three days of watching are not seven, and NU7's past began long before we watched it.
    expect(
      body.orphanRate.windows.map((w: { window: string; partial: boolean }) => [
        w.window,
        w.partial,
      ]),
    ).toEqual([
      ["24h", false],
      ["7d", true],
      ["30d", true],
      ["before-upgrade", true],
      ["since-upgrade", false],
    ]);
    expect(body.orphanRate.days[0]).toEqual({
      day: "2026-11-08",
      ratePct: 0.087,
      orphans: 1,
      blocks: 1150,
      partial: false,
    });
  });

  it("gives no rate over no blocks, and says why: not yet begun, or not held by us", async () => {
    const body = await (await app(reader()).request("/v1/reorgs/summary")).json();
    expect(body.orphanRate.windows[4]).toMatchObject({ ratePct: null, blocks: 0 });
    expect(body.unknowns).toMatchObject({
      "orphanRate.windows.4.ratePct": "nonexistent",
      "orphanRate.windows.4.firstBlockAt": "nonexistent",
      "orphanRate.windows.4.lastBlockAt": "nonexistent",
      "orphanRate.days.1.ratePct": "unmeasured",
    });
  });

  it("names no upgrade where the network has none scheduled", async () => {
    const none = rate({ upgrade: null });
    const body = await (
      await app(reader({ orphanRate: async () => none })).request("/v1/reorgs/summary")
    ).json();
    expect(body.orphanRate.upgrade).toBeNull();
    expect(body.unknowns["orphanRate.upgrade"]).toBe("nonexistent");
  });

  it("marks the running week and the one observation began in, and gives a quiet week no depth", async () => {
    const body = await (await app(reader()).request("/v1/reorgs/summary")).json();
    expect(body.weeks).toEqual([
      { weekStart: "2026-11-02", reorgs: 3, deepest: 2, partial: true },
      { weekStart: "2026-11-09", reorgs: 0, deepest: null, partial: true },
    ]);
    expect(body.weeksAsOf).toBe(NOW);
    expect(body.unknowns["weeks.1.deepest"]).toBe("nonexistent");
    expect(body.unknowns["weeks.0.deepest"]).toBeUndefined();
  });

  it("marks no whole week partial", async () => {
    const whole = weeks();
    whole.weeks.unshift({ timestamp: TODAY - 14 * DAY, reorgs: 1, deepest: 1 });
    whole.observingSince = TODAY - 14 * DAY;
    const body = await (
      await app(reader({ weeks: async () => whole })).request("/v1/reorgs/summary")
    ).json();
    expect(body.weeks.map((w: { partial: boolean }) => w.partial)).toEqual([false, false, true]);
  });

  it("still answers every field it had when neither read can be made", async () => {
    const none = reader({ orphanRate: async () => null, weeks: async () => null });
    for (const res of [
      await app(none).request("/v1/reorgs/summary"),
      await app().request("/v1/reorgs/summary"),
    ]) {
      const body = await res.json();
      expect(res.status).toBe(200);
      for (const key of TODAYS_FIELDS) expect(body, key).toHaveProperty(key);
      expect(body.observedCount).toBe(3);
      expect(body.deepestDepth).toBe(2);
      expect(body).toMatchObject({ orphanRate: null, weeks: null, weeksAsOf: null });
      expect(body.unknowns).toEqual({
        orphanRate: "unmeasured",
        weeks: "unmeasured",
        weeksAsOf: "unmeasured",
      });
      // An outage of ours must not sit in a shared cache as long as a measurement does.
      expect(res.headers.get("cache-control")).toBe("public, max-age=15, s-maxage=15");
    }
  });

  it("loses only the read that failed", async () => {
    const body = await (
      await app(reader({ orphanRate: async () => null })).request("/v1/reorgs/summary")
    ).json();
    expect(body.orphanRate).toBeNull();
    expect(body.weeks).toHaveLength(2);
  });

  it("keeps the reason for a depth nobody has observed", async () => {
    const body = await (await app(reader(), corePool(null)).request("/v1/reorgs/summary")).json();
    expect(body.deepestDepth).toBeNull();
    expect(body.unknowns.deepestDepth).toBe("nonexistent");
  });

  it("is cached for minutes, not the hours an aggregate is: a 24-hour rate moves", async () => {
    const res = await app(reader()).request("/v1/reorgs/summary");
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=300, stale-while-revalidate=600",
    );
  });
});
