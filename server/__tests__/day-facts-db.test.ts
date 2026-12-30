import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { computeBoundaryDay } from "../boundary-daily";
import {
  DayFactsTracker,
  LARGEST_STORED,
  UNSTATED_FLOOR,
  computeDayFacts,
  dayFactsToCompute,
  loadBlockFactsDays,
  loadBlockFactsWindow,
  loadLargest,
  mergeBlockFacts,
} from "../day-facts";
import type { Pacer } from "../job-pacer";

/**
 * The day-facts tables against a real Postgres: intervals across a day's edge and with a clock
 * that runs backwards, ties, values no index can state, and a recompute after a reorg.
 *
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/explorer \
 *     npx vitest run server/__tests__/day-facts-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_day_facts_test";

const withDatabase = (url: string, name: string): string => {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
};

const DAY = 86_400;
const ZEC = 100_000_000;
const D = Date.parse("2026-09-10T00:00:00Z") / 1000;

type Io = [io: "in" | "out", value: number | null, type?: string | null];
interface Tx {
  txid: string;
  kind: "transparent" | "shielded" | "mixed" | "coinbase";
  version?: number;
  direction?: string;
  /** Net into Orchard and Ironwood, in domain sign. */
  orchard?: number;
  ironwood?: number;
  io?: Io[];
}

const pacer = (verdict: "continue" | "abort" = "continue"): Pacer => ({
  preflight: async () => {},
  afterUnit: async () => verdict,
  stats: { sleptMs: 0, stallSamples: 0, maxBlocksBehind: 0 },
});

describeDb("day facts", () => {
  let pool: Pool;

  async function block(height: number, timestamp: number, txs: Tx[] = []): Promise<void> {
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
       VALUES ($1, $2, $3, $4, 1000, $5)`,
      [height, `h${height}`, `h${height - 1}`, timestamp, txs.length],
    );
    for (const t of txs) {
      await pool.query(
        `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, size_bytes, version,
                         direction, orchard_actions, orchard_value_balance_zat, ironwood_actions,
                         ironwood_value_balance_zat)
         VALUES ($1, $2, $3, $4, $5, 200, $6, $7, $8, $9, $10, $11)`,
        [
          t.txid,
          height,
          timestamp,
          t.kind === "coinbase",
          t.kind,
          t.version ?? 5,
          t.direction ?? null,
          t.orchard === undefined ? null : 2,
          t.orchard ?? null,
          t.ironwood === undefined ? null : 2,
          t.ironwood ?? null,
        ],
      );
      for (const [ordinal, [io, value, type]] of (t.io ?? []).entries()) {
        await pool.query(
          `INSERT INTO tx_transparent_io (txid, io, ordinal, value_zat, script_type, block_height)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [t.txid, io, ordinal, value, type === undefined ? "pubkeyhash" : type, height],
        );
      }
    }
  }
  const all = async (sql: string) => (await pool.query(sql)).rows as Record<string, unknown>[];
  const intervals = () =>
    all(`SELECT day::text, blocks, intervals, sum_seconds::int AS sum, max_seconds AS max,
                max_height AS at, max_ties AS ties, over_600, over_1800, over_3600
           FROM block_facts_daily ORDER BY day`);

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${TEST_DB}`);
    } finally {
      await admin.end();
    }
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, TEST_DB) });
    await pool.query(readFileSync("server/schema-chain.sql", "utf8"));
    await pool.query(readFileSync("server/schema.sql", "utf8"));
  });
  beforeEach(async () => {
    await pool.query(
      `TRUNCATE block_facts_daily, tx_version_daily, output_type_daily, largest_tx_daily,
                value_band_daily, tx_transparent_io, tx, block CASCADE`,
    );
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("files an interval under the day of the block that ends it, by height and not by clock", async () => {
    await block(1, D - 700);
    await block(2, D + 100); // 800 s, across midnight: the later day's
    await block(3, D + 90); // a clock behind its parent's: -10 s
    await block(4, D + 2_000); // 1,910 s
    await block(5, D + 3_910); // 1,910 s again
    for (const d of [D - DAY, D]) await computeDayFacts(pool, d);
    expect(await intervals()).toEqual([
      // The chain's first stored block has no parent, so it ends no interval.
      {
        day: "2026-09-09",
        blocks: 1,
        intervals: 0,
        sum: 0,
        max: null,
        at: null,
        ties: 0,
        over_600: 0,
        over_1800: 0,
        over_3600: 0,
      },
      {
        day: "2026-09-10",
        blocks: 4,
        intervals: 4,
        sum: 4_610,
        max: 1_910,
        at: 4,
        ties: 2,
        over_600: 3,
        over_1800: 2,
        over_3600: 0,
      },
    ]);
  });

  it("reads a window live as the stored days have it, and merges days into the same answer", async () => {
    await block(1, D - 100, [{ txid: "a", kind: "transparent", io: [["out", 1]] }]);
    await block(2, D + 500);
    await block(3, D + 4_000);
    await block(4, D + DAY + 10);
    await pool.query(
      "UPDATE block SET transparent_tx_count = height, mixed_tx_count = 2, total_fee_zat = CASE WHEN height = 3 THEN NULL ELSE 10 END",
    );
    for (const k of [-1, 0, 1]) await computeDayFacts(pool, D + k * DAY);
    const days = await loadBlockFactsDays(pool);
    expect(days.map((d) => d.start)).toEqual([D - DAY, D, D + DAY]);
    const { rows: live, ...reach } = await loadBlockFactsWindow(pool, D - DAY, D + 2 * DAY, DAY);
    expect(live).toEqual(days.map(({ day: _day, countedThrough: _through, ...d }) => d));
    const { rows: times } = await pool.query<{ t: number }>(
      "SELECT timestamp::int AS t FROM block ORDER BY height DESC LIMIT 11",
    );
    const sorted = times.map((r) => r.t).sort((a, b) => a - b);
    expect(reach).toEqual({
      tip: times[0]!.t,
      settledTo: sorted[Math.ceil(sorted.length / 2) - 1],
    });
    // A window without a block still says how far the blocks reach.
    expect(await loadBlockFactsWindow(pool, 0, 60, 60)).toEqual({ rows: [], ...reach });
    const [start, ...none] = (await loadBlockFactsWindow(pool, D - DAY, D + 2 * DAY, 10 * DAY))
      .rows;
    expect(none).toEqual([]);
    const { start: _start, ...whole } = start!;
    expect(mergeBlockFacts(live.map(({ start: _s, ...f }) => f))).toEqual(whole);
    expect(whole).toMatchObject({ blocks: 4, transparentTxs: 10, feesZat: 30, feeBlocks: 3 });
    const { rows: hours } = await loadBlockFactsWindow(pool, D, D + 7_200, 3_600);
    expect(hours.map((h) => [h.start - D, h.blocks, h.longest?.seconds])).toEqual([
      [0, 1, 600],
      [3_600, 1, 3_500],
    ]);
  });

  it("ranks a window from its days, showing the row past the limit and every band", async () => {
    const pay = (txid: string, zec: number): Tx => ({
      txid,
      kind: "transparent",
      io: [["out", zec * ZEC]],
    });
    await block(1, D + 1, [pay("b", 7), pay("c", 3)]);
    await block(2, D + DAY + 1, [pay("a", 7), pay("d", 9)]);
    for (const k of [0, 1]) await computeDayFacts(pool, D + k * DAY);
    const read = (to: string, limit: number) =>
      loadLargest(pool, "transparent", "2026-09-10", to, limit);
    const two = await read("2026-09-12", 2);
    expect(two.rows.map((r) => [r.txid, r.valueZat / ZEC, r.timestamp - D])).toEqual([
      ["d", 9, DAY + 1],
      ["a", 7, DAY + 1],
      ["b", 7, 1],
    ]);
    expect(two.newest).toBe(D + DAY);
    // Both were counted when the newest block was the second day's first.
    expect(two.days).toEqual([
      { day: D, countedThrough: D + DAY + 1 },
      { day: D + DAY, countedThrough: D + DAY + 1 },
    ]);
    expect(two.bands).toEqual([
      { floorZat: 2 * ZEC, txs: 1 },
      { floorZat: 5 * ZEC, txs: 3 },
    ]);
    // `to` is exclusive.
    expect((await read("2026-09-11", 5)).rows.map((r) => r.txid)).toEqual(["b", "c"]);
    expect(await loadLargest(pool, "migration", "2026-09-10", "2026-09-12", 5)).toEqual({
      rows: [],
      bands: [],
      newest: D + DAY,
      days: two.days,
    });
  });

  it("counts versions and output types apart by kind, an unnamed type as other", async () => {
    await block(1, D + 1, [
      { txid: "cb", kind: "coinbase", version: 4, io: [["out", 5 * ZEC]] },
      {
        txid: "a",
        kind: "transparent",
        version: 4,
        io: [
          ["in", 9],
          ["out", 0, "nulldata"],
          ["out", 0, "nulldata"],
          ["out", 5, "witness_v9"],
          ["out", 1, null],
        ],
      },
      { txid: "b", kind: "shielded", version: 6, orchard: -1 },
    ]);
    await computeDayFacts(pool, D);
    expect(await all("SELECT version, kind, txs FROM tx_version_daily ORDER BY 1, 2")).toEqual([
      { version: 4, kind: "coinbase", txs: 1 },
      { version: 4, kind: "transparent", txs: 1 },
      { version: 6, kind: "shielded", txs: 1 },
    ]);
    expect(
      await all("SELECT script_type, kind, outputs, txs FROM output_type_daily ORDER BY 1, 2"),
    ).toEqual([
      { script_type: "nulldata", kind: "transparent", outputs: 2, txs: 1 },
      { script_type: "other", kind: "transparent", outputs: 2, txs: 1 },
      { script_type: "pubkeyhash", kind: "coinbase", outputs: 1, txs: 1 },
    ]);
  });

  it("ranks by value then txid, bands by lower edge, and keeps an unstated value apart", async () => {
    await block(1, D + 1, [
      { txid: "cb", kind: "coinbase", io: [["out", 1_000_000 * ZEC]] },
      { txid: "t2", kind: "transparent", io: [["out", 7 * ZEC]] },
      {
        txid: "t1",
        kind: "transparent",
        io: [
          ["out", 4 * ZEC],
          ["out", 3 * ZEC],
        ],
      },
      { txid: "edge", kind: "transparent", io: [["out", 5 * ZEC]] },
      { txid: "dust", kind: "transparent", io: [["out", 5]] },
      {
        txid: "gone",
        kind: "transparent",
        io: [
          ["in", null],
          ["out", 0, "nulldata"],
        ],
      },
      // Shields 40 ZEC, paying nothing to a transparent output: its inputs are its public value.
      {
        txid: "sh",
        kind: "mixed",
        direction: "shielding",
        orchard: 40 * ZEC,
        io: [["in", 41 * ZEC]],
      },
      { txid: "mig", kind: "shielded", orchard: -3 * ZEC, ironwood: 2 * ZEC },
    ]);
    await computeDayFacts(pool, D);
    expect(
      await all(
        `SELECT measure, rank, txid, kind, value_zat::text AS zat FROM largest_tx_daily ORDER BY measure, rank`,
      ),
    ).toEqual([
      { measure: "migration", rank: 1, txid: "mig", kind: "shielded", zat: String(2 * ZEC) },
      { measure: "shielding", rank: 1, txid: "sh", kind: "mixed", zat: String(40 * ZEC) },
      { measure: "transparent", rank: 1, txid: "sh", kind: "mixed", zat: String(41 * ZEC) },
      { measure: "transparent", rank: 2, txid: "t1", kind: "transparent", zat: String(7 * ZEC) },
      { measure: "transparent", rank: 3, txid: "t2", kind: "transparent", zat: String(7 * ZEC) },
      { measure: "transparent", rank: 4, txid: "edge", kind: "transparent", zat: String(5 * ZEC) },
      { measure: "transparent", rank: 5, txid: "dust", kind: "transparent", zat: "5" },
    ]);
    expect(
      await all(
        `SELECT floor_zat::text AS floor, txs FROM value_band_daily WHERE measure = 'transparent' ORDER BY floor_zat`,
      ),
    ).toEqual([
      { floor: String(UNSTATED_FLOOR), txs: 1 },
      { floor: "0", txs: 1 },
      { floor: String(5 * ZEC), txs: 3 },
      { floor: String(20 * ZEC), txs: 1 },
    ]);
    // The same amount the all-time record measures.
    expect((await computeBoundaryDay(pool, D)).shielding).toEqual({
      zat: 40 * ZEC,
      ties: 1,
      txid: "sh",
    });
  });

  it("stores one row past the longest list, so a tie at its end is seen", async () => {
    await block(
      1,
      D + 1,
      Array.from({ length: LARGEST_STORED + 3 }, (_, k) => ({
        txid: `t${String(k).padStart(3, "0")}`,
        kind: "transparent" as const,
        io: [["out", ZEC] as Io],
      })),
    );
    await computeDayFacts(pool, D);
    const [row] = await all("SELECT count(*)::int AS n, max(txid) AS last FROM largest_tx_daily");
    expect(row).toEqual({
      n: LARGEST_STORED,
      last: `t${String(LARGEST_STORED - 1).padStart(3, "0")}`,
    });
  });

  it("replaces a day whole when its blocks are replaced", async () => {
    await block(1, D + 1, [{ txid: "old", kind: "transparent", version: 4, io: [["out", ZEC]] }]);
    await computeDayFacts(pool, D);
    await pool.query("DELETE FROM block WHERE height = 1");
    await block(1, D + 2, [
      {
        txid: "new",
        kind: "mixed",
        direction: "indeterminate",
        io: [["out", 2 * ZEC, "scripthash"]],
      },
    ]);
    await computeDayFacts(pool, D);
    expect(await all("SELECT txid FROM largest_tx_daily")).toEqual([{ txid: "new" }]);
    expect(await all("SELECT version, kind FROM tx_version_daily")).toEqual([
      { version: 5, kind: "mixed" },
    ]);
    expect(await all("SELECT script_type FROM output_type_daily")).toEqual([
      { script_type: "scripthash" },
    ]);
    expect(await all("SELECT floor_zat::text AS f FROM value_band_daily")).toEqual([
      { f: String(2 * ZEC) },
    ]);
  });

  it("walks missing days newest first, resumes, and waits its turn for history only", async () => {
    for (let k = 0; k < 6; k += 1) await block(k + 1, D + k * DAY);
    const last = D + 5 * DAY;
    const days = [5, 4, 3, 2, 1, 0].map((k) => D + k * DAY);
    expect(await dayFactsToCompute(pool, D, last)).toEqual(days);
    const tracker = (over: object = {}) =>
      new DayFactsTracker({
        pool,
        pacer: () => pacer(),
        log: () => {},
        now: () => (last + 60) * 1000,
        ...over,
      });
    expect(await tracker({ ready: async () => false }).refresh()).toEqual({
      computed: 3,
      aborted: false,
    });
    expect(await tracker({ pacer: () => pacer("abort") }).refresh()).toEqual({
      computed: 1,
      aborted: true,
    });
    expect(await tracker().refresh()).toEqual({ computed: 6, aborted: false });
    expect(await dayFactsToCompute(pool, D, last)).toEqual(days.slice(0, 3));
    expect(await intervals()).toHaveLength(6);
  });

  it("counts a day again that was last counted before it was over, however old", async () => {
    await block(1, D + 3_600);
    await computeDayFacts(pool, D); // half a day in, and then nothing ran for five days
    await block(2, D + 20 * 3_600);
    for (let k = 1; k < 6; k += 1) await block(k + 2, D + k * DAY);
    const last = D + 5 * DAY;
    for (let k = 1; k < 6; k += 1) await computeDayFacts(pool, D + k * DAY);
    expect(await dayFactsToCompute(pool, D, last)).toContain(D);
    await computeDayFacts(pool, D);
    expect((await intervals())[0]).toMatchObject({ day: "2026-09-10", blocks: 2 });
    expect(await dayFactsToCompute(pool, D, last)).not.toContain(D);
  });
});
