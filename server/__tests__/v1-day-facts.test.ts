import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import type {
  BlockFactsAt,
  BlockFactsDay,
  LargestWindow,
  LiveBlockFacts,
  OutputTypeDayRow,
  VersionDayRow,
} from "../day-facts";
import {
  V1_ANALYTICS_BLOCKS_PATH,
  V1_LARGEST_PATH,
  V1_OUTPUT_TYPES_PATH,
  V1_TX_VERSIONS_PATH,
  v1DayFactsRoutes,
  type V1DayFactsDeps,
} from "../v1/day-facts";

/** The four day-facts routes over injected rows: windows, zeros against gaps, ties, and echoes. */
const DAY = 86_400;
const D = Date.UTC(2026, 8, 10) / 1000;
const NOW = D + 3 * DAY + 3_600 * 5;

const facts = (start: number, over: Partial<BlockFactsAt> = {}): BlockFactsAt => ({
  start,
  blocks: 10,
  firstHeight: 100,
  lastHeight: 109,
  transparentTxs: 5,
  mixedTxs: 3,
  shieldedTxs: 2,
  feesZat: 1_000,
  feeBlocks: 10,
  intervals: 10,
  sumSeconds: 750,
  longest: { seconds: 300, height: 104, ties: 1 },
  over600: 0,
  over1800: 0,
  over3600: 0,
  ...over,
});

const day = (i: number, countedThrough = NOW): BlockFactsDay => ({
  ...facts(D + i * DAY),
  day: D + i * DAY,
  countedThrough,
});
const counted = (...days: number[]) => days.map((i) => ({ day: D + i * DAY, countedThrough: NOW }));

const LARGEST: LargestWindow = {
  rows: [9, 7, 7].map((zec, i) => ({
    txid: "abc"[i]!,
    height: 200 + i,
    timestamp: D,
    kind: i === 0 ? "shielded" : "mixed",
    valueZat: zec * 1e8,
  })),
  bands: [
    { floorZat: -1, txs: 2 },
    { floorZat: 0, txs: 4 },
    { floorZat: 5e8, txs: 3 },
  ],
  newest: D + 3 * DAY,
  days: counted(0, 1, 2, 3),
};

const VERSIONS: VersionDayRow[] = [
  { day: D, countedThrough: NOW, version: 4, kind: "transparent", txs: 6 },
  { day: D, countedThrough: NOW, version: 5, kind: "coinbase", txs: 10 },
  { day: D + DAY, countedThrough: NOW, version: 5, kind: "shielded", txs: 4 },
];
const TYPES: OutputTypeDayRow[] = [
  { day: D, countedThrough: NOW, type: "nulldata", kind: "mixed", outputs: 3, txs: 2 },
  { day: D, countedThrough: NOW, type: "pubkeyhash", kind: "mixed", outputs: 5, txs: 2 },
];

const live =
  (rows: BlockFactsAt[], over: Partial<LiveBlockFacts> = {}) =>
  async () => ({
    rows,
    tip: NOW - 40,
    settledTo: NOW - 200,
    ...over,
  });

async function get(path: string, deps: Partial<V1DayFactsDeps> = {}) {
  const res = await v1DayFactsRoutes({
    pool: {} as Pool,
    now: () => NOW * 1000,
    blockDays: async () => [0, 1, 2, 3].map((i) => day(i)),
    blockWindow: live([facts(D), facts(D + 2 * 3_600, { blocks: 1, feeBlocks: 0 })]),
    largest: async (_by, _from, _to, limit) => ({
      ...LARGEST,
      rows: LARGEST.rows.slice(0, limit + 1),
    }),
    versionDays: async () => VERSIONS,
    outputTypeDays: async () => TYPES,
    ...deps,
  }).request(path);
  return { res, body: await res.json() };
}

describe("/v1/analytics/blocks", () => {
  it("lists an hour without a block as a counted zero, its measures nonexistent", async () => {
    const { body } = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-10T00:00Z&to=2026-09-10T03:00Z`,
    );
    expect(body.query).toEqual({
      from: "2026-09-10T00:00Z",
      to: "2026-09-10T03:00Z",
      interval: "hour",
    });
    expect(body.data.points.map((p: { blocks: number }) => p.blocks)).toEqual([10, 0, 1]);
    expect(body.data.points[1]).toMatchObject({ periodStart: "2026-09-10T01:00Z", heights: null });
    expect(body.unknowns["data.points.1.intervals.longest"]).toBe("nonexistent");
    // A block whose fees are not known is not one that collected none.
    expect(body.data.points[2].fees).toEqual({ value: null, blocks: 0 });
    expect(body.unknowns["data.points.2.fees.value"]).toBe("unmeasured");
    expect(body.data.totals).toMatchObject({ blocks: 11, transactions: { coinbase: 11 } });
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
  });

  it("stops at the newest block, and says so, rather than drawing empty hours after it", async () => {
    const { body } = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-13&to=2026-09-14&interval=hour`,
      { blockWindow: live([facts(D + 3 * DAY)]) },
    );
    expect(body.data.points.at(-1).periodStart).toBe("2026-09-13T04:00Z");
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes.join()).toMatch(/Counted through the newest block/);
  });

  it("notes a stored day that is missing, and never draws it as a day without blocks", async () => {
    const days = async () => [0, 1, 3].map((i) => day(i));
    const { body } = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-01&to=2026-09-12&interval=day`,
      { blockDays: days },
    );
    expect(body.data.points).toHaveLength(2);
    expect(body.coverage.notes).toEqual(["9 of the window's days are not counted yet."]);
  });

  it("says a window ends today or later is counted so far", async () => {
    const { body } = await get(`${V1_ANALYTICS_BLOCKS_PATH}?from=2016-10-28&to=2026-12-01`);
    expect(body.coverage.notes).toContain(
      "2026-09-13 is counted only up to the block of 2026-09-13T05:00Z.",
    );
    expect(body.data.interval).toBe("month");
  });

  it("calls a day counted before it was over partial, however long ago that was", async () => {
    // Yesterday, counted to 15:00 and never since: the days after it changed nothing about it.
    const blockDays = async () => [day(0), day(1), day(2, D + 2 * DAY + 15 * 3_600)];
    const { body } = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-01&to=2026-09-13&interval=day`,
      { blockDays },
    );
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes[0]).toBe(
      "2026-09-12 is counted only up to the block of 2026-09-12T15:00Z.",
    );
    expect(body.data.points.map((p: { complete: boolean }) => p.complete)).toEqual([
      true,
      true,
      false,
    ]);
    // Counted just after midnight: a block stamped before it can still come.
    const early = await get(`${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-10&to=2026-09-11`, {
      blockDays: async () => [day(0, D + DAY + 600)],
      blockWindow: live([facts(D)]),
    });
    expect(early.body.coverage.status).toBe("complete"); // read live, not from the stored day
  });

  it("marks a day or an hour the window cuts, and leaves the window itself complete", async () => {
    const days = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-10T14:30Z&to=2026-09-12T10:00Z&interval=day`,
      { blockWindow: live([0, 1, 2].map((i) => facts(D + i * DAY))) },
    );
    expect(days.body.data.points.map((p: { complete: boolean }) => p.complete)).toEqual([
      false,
      true,
      false,
    ]);
    expect(days.body.coverage.status).toBe("complete");
    expect(days.body.coverage.notes[0]).toMatch(/the window cuts it/);
    const hours = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-10T00:30Z&to=2026-09-10T02:00Z`,
    );
    expect(hours.body.data.points[0].complete).toBe(false);
    const month = await get(`${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-01&interval=month`);
    expect(month.body.data.points[0].complete).toBe(false);
  });

  it("gives no figures for a window it has counted nothing of", async () => {
    const later = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-10-01&to=2026-12-01&interval=month`,
    );
    expect(later.body.data).toBeNull();
    expect(later.body.unknowns).toEqual({ data: "unmeasured" });
    expect(later.body.coverage.status).toBe("partial");
    const before = await get(`${V1_ANALYTICS_BLOCKS_PATH}?from=2010-01-01&to=2010-01-02`, {
      blockWindow: live([]),
    });
    expect(before.body.unknowns).toEqual({ data: "nonexistent" });
    expect(before.body.coverage).toEqual({
      status: "complete",
      notes: ["This window ends before the first block, 2016-10-28."],
    });
  });

  it("does not miss days from before the chain", async () => {
    const { body } = await get(`${V1_ANALYTICS_BLOCKS_PATH}?from=2016-10-01&to=2016-10-30`, {
      blockDays: async () =>
        ["2016-10-28", "2016-10-29"].map((d) => {
          const start = Date.parse(`${d}T00:00:00Z`) / 1000;
          return { ...facts(start), day: start, countedThrough: NOW };
        }),
    });
    expect(body.coverage.status).toBe("complete");
    expect(body.data.totals.blocks).toBe(20);
  });

  it("calls the chain's first month complete, though it began before the chain", async () => {
    const first = Date.UTC(2016, 9, 28) / 1000;
    const october = [0, 1, 2, 3].map((i) => first + i * DAY);
    const { body } = await get(`${V1_ANALYTICS_BLOCKS_PATH}?to=2016-11-01&interval=month`, {
      blockDays: async () =>
        october.map((d) => ({ ...facts(d), day: d, countedThrough: d + 2 * DAY })),
    });
    expect(body.data.points).toMatchObject([{ periodStart: "2016-10-01", complete: true }]);
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
    const asked = await get(
      `${V1_ANALYTICS_BLOCKS_PATH}?from=2016-10-28&to=2016-11-01&interval=month`,
      { blockWindow: live(october.map((d) => facts(d))) },
    );
    expect(asked.body.data.points[0].complete).toBe(true);
  });

  it("does not close an hour while a block stamped inside it can still arrive", async () => {
    // The newest block is stamped past 03:00, the median of the last eleven is not.
    const reach = { tip: D + 3 * 3_600 + 5, settledTo: D + 3 * 3_600 - 60 };
    const q = `${V1_ANALYTICS_BLOCKS_PATH}?from=2026-09-10T00:00Z&to=2026-09-10T03:00Z`;
    const early = await get(q, { blockWindow: live([facts(D)], reach) });
    expect(early.body.data.points.map((p: { complete: boolean }) => p.complete)).toEqual([
      true,
      true,
      false,
    ]);
    expect(early.body.coverage.status).toBe("partial");
    expect(early.body.coverage.notes[0]).toMatch(/can still arrive/);
    const later = await get(q, {
      blockWindow: live([facts(D)], { ...reach, settledTo: D + 3 * 3_600 - 1 }),
    });
    expect(later.body.data.points[2].complete).toBe(true);
    expect(later.body.coverage.status).toBe("complete");
  });

  it("refuses what it cannot read, naming it", async () => {
    for (const q of [
      "from=2026-01-01&to=2026-03-01&interval=hour",
      "from=2026-01-01T00:00Z&to=2026-03-01",
      "from=2026-01-01T00:00Z",
      "from=2026-01-01T00:00:30Z&to=2026-01-02",
      "from=2026-01-02T00:00Z&to=2026-01-01T00:00Z",
      "interval=day",
      "interval=week",
      "hour=3",
    ]) {
      expect((await get(`${V1_ANALYTICS_BLOCKS_PATH}?${q}`)).res.status, q).toBe(400);
    }
  });

  it("answers 503 while nothing is counted, and does not keep it", async () => {
    let filled = false;
    const app = v1DayFactsRoutes({
      pool: {} as Pool,
      now: () => NOW * 1000,
      blockDays: async () => (filled ? [day(0)] : []),
    });
    expect((await app.request(V1_ANALYTICS_BLOCKS_PATH)).status).toBe(503);
    filled = true;
    expect((await app.request(V1_ANALYTICS_BLOCKS_PATH)).status).toBe(200);
  });
});

describe("/v1/analytics/largest", () => {
  it("counts each amount cumulatively, up to the first nothing reached", async () => {
    const { body } = await get(`${V1_LARGEST_PATH}?by=migration&limit=2`);
    expect(body.data.transactions.map((t: { rank: number }) => t.rank)).toEqual([1, 2]);
    expect(body.data.transactions[0].kind).toBe("fullyShielded");
    expect(body.data.tiedAtEnd).toBe(true);
    const at = body.data.counts.atLeast as { value: { zec: string }; transactions: number }[];
    expect(at.at(-2)).toEqual({ value: { zat: 5e8, zec: "5.00000000" }, transactions: 3 });
    expect(at.at(-1)).toMatchObject({ value: { zec: "10.00000000" }, transactions: 0 });
    // The transactions below 0.01 ZEC are counted; those with no amount are apart.
    expect(body.data.counts).toMatchObject({ transactions: 7, unmeasured: 2 });
    expect((await get(`${V1_LARGEST_PATH}?limit=3`)).body.data.tiedAtEnd).toBe(false);
  });

  it("carries the days not counted yet, and is no answer while there is none", async () => {
    const some = await get(`${V1_LARGEST_PATH}?from=2026-09-01&to=2026-09-12`, {
      largest: async () => ({ ...LARGEST, days: counted(0, 1) }),
    });
    expect(some.body.coverage.notes).toEqual(["9 of the window's days are not counted yet."]);
    const none = await get(V1_LARGEST_PATH, {
      largest: async () => ({ ...LARGEST, newest: null, days: [] }),
    });
    expect(none.res.status).toBe(503);
  });

  it("asks the index for whole days, today's included and none beyond", async () => {
    const asked: unknown[] = [];
    await get(`${V1_LARGEST_PATH}?to=2030-01-01`, {
      largest: async (...args) => {
        asked.push(args);
        return LARGEST;
      },
    });
    expect(asked).toEqual([["transparent", "2016-10-28", "2026-09-14", 10]]);
  });

  it("refuses an unknown measure or limit", async () => {
    for (const q of ["by=shielded", "limit=0", "limit=26", "limit=x", "interval=day"]) {
      expect((await get(`${V1_LARGEST_PATH}?${q}`)).res.status, q).toBe(400);
    }
  });
});

describe("/v1/analytics/tx-versions and /output-types", () => {
  it("splits each version by kind, coinbase among them", async () => {
    const { body } = await get(`${V1_TX_VERSIONS_PATH}?from=2026-09-10&to=2026-09-12&interval=day`);
    expect(body.data.totals.transactions).toBe(20);
    expect(body.data.totals.versions).toEqual([
      {
        version: 4,
        transactions: 6,
        byKind: { transparent: 6, mixed: 0, fullyShielded: 0, coinbase: 0 },
      },
      {
        version: 5,
        transactions: 14,
        byKind: { transparent: 0, mixed: 0, fullyShielded: 4, coinbase: 10 },
      },
    ]);
    expect(body.data.points).toHaveLength(2);
    expect(body.coverage.status).toBe("complete");
  });

  it("keeps outputs and the transactions carrying them apart", async () => {
    const { body } = await get(`${V1_OUTPUT_TYPES_PATH}?from=2026-09-10&to=2026-09-11`);
    expect(body.data.totals).toMatchObject({
      outputs: 8,
      types: [
        { type: "nulldata", outputs: 3, transactions: 2 },
        { type: "pubkeyhash", outputs: 5, transactions: 2 },
      ],
    });
  });

  it("gives no zero for a window past the newest day counted", async () => {
    for (const path of [V1_TX_VERSIONS_PATH, V1_OUTPUT_TYPES_PATH]) {
      const { body } = await get(`${path}?from=2026-09-12&to=2026-09-13`);
      expect(body.data, path).toBeNull();
      expect(body.unknowns, path).toEqual({ data: "unmeasured" });
    }
    const largest = await get(`${V1_LARGEST_PATH}?from=2026-09-12&to=2026-09-13`, {
      largest: async () => ({ ...LARGEST, rows: [], bands: [], days: [] }),
    });
    expect(largest.body.data).toBeNull();
  });

  it("says how far a series behind the clock is counted", async () => {
    const { body } = await get(`${V1_OUTPUT_TYPES_PATH}?from=2026-09-10`);
    expect(body.coverage.notes[0]).toBe("Counted through 2026-09-10.");
    expect(body.data.points[0].complete).toBe(false);
  });
});
