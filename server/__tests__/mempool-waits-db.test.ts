import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  feeConventionBucket,
  type FeeConventionBucket,
  type MempoolFeeTier,
  type MempoolWaits,
} from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { isMempoolWaits } from "@/data/mempool-waits-source";
import { MEMPOOL_WAITS_PATH, chartSeriesRoutes } from "../chart-series-routes";
import type { Pacer } from "../job-pacer";
import {
  BLOCK_STATES_SQL,
  DAY_ARRIVALS_SQL,
  DAY_TXS_SQL,
  DAY_WAITS_SQL,
  NEXT_DAY_HEIGHT_SQL,
  computeMempoolWaitDay,
} from "../mempool-waits";
import { loadMempoolWaitFrame, loadMempoolWaits } from "../mempool-waits-read";
import {
  HELD_RECHECKS_PER_PASS,
  MempoolWaitTracker,
  mempoolWaitDaysToCompute,
} from "../mempool-waits-tracker";

/**
 * The mempool-wait day against a real Postgres: which blocks are covered and why not, what each
 * transaction of a covered block is, the fee tiers, the percentiles against `percentile_disc`,
 * what never mined, the day's edges by our own clock, and a reorg. In a non-UTC session.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/__tests__/mempool-waits-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_mempool_waits_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const DAY = Date.parse("2026-12-10T00:00:00Z") / 1000;
const NOON = DAY + 12 * 3_600;
const id = (n: number) => n.toString(16).padStart(64, "0");
const hashOf = (h: number, fork = 0) => id(h * 10 + fork + 1_000_000_000);

const pacer = (): Pacer => ({
  preflight: async () => {},
  afterUnit: async () => "continue",
  stats: { sleptMs: 0, stallSamples: 0, maxBlocksBehind: 0 },
});

describeDb("mempool wait days", () => {
  let pool: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${TEST_DB}`);
    } finally {
      await admin.end();
    }
    pool = new Pool({
      connectionString: withDatabase(DATABASE_URL!, TEST_DB),
      options: "-c TimeZone=Pacific/Honolulu",
    });
    await pool.query(readFileSync("server/schema-chain.sql", "utf8"));
    await pool.query(readFileSync("server/schema.sql", "utf8"));
    // Applied on every boot: a second application must be a no-op.
    await pool.query(readFileSync("server/schema.sql", "utf8"));
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE block, tx, mempool_tx, mempool_watch_span, mempool_tip_seen, mempool_wait_daily,
                mempool_arrival_daily, mempool_wait_day RESTART IDENTITY CASCADE`,
    );
  });

  const span = (from: number, to: number) =>
    pool.query(
      `INSERT INTO mempool_watch_span (started_at, last_poll_at, closed_at, polls)
       VALUES ($1, $2, $2, 5)`,
      [from, to],
    );

  /** A block stored at `received` (our index) and seen as the tip at `seen` (the recorder). */
  async function block(
    height: number,
    received: number | null,
    seen: number | null,
    fork = 0,
  ): Promise<void> {
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count, received_at)
       VALUES ($1, $2, $3, $4, 1000, 1, $5)`,
      [height, hashOf(height, fork), hashOf(height - 1), (received ?? seen ?? DAY) - 20, received],
    );
    await pool.query(
      `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, version, size_bytes, kind)
       VALUES ($1, $2, $3, true, 5, 200, 'coinbase')`,
      [id(height * 1000 + 7_000_000 + fork), height, received ?? DAY],
    );
    if (seen !== null) {
      await pool.query(
        "INSERT INTO mempool_tip_seen (hash, height, seen_at, span_id) VALUES ($1, $2, $3, 1)",
        [hashOf(height, fork), height, seen],
      );
    }
  }

  const mined = (txid: number, height: number, kind = "transparent") =>
    pool.query(
      `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, version, size_bytes, kind)
       VALUES ($1, $2, $3, false, 5, 500, $4)`,
      [id(txid), height, DAY, kind],
    );

  interface Arrival {
    at: number | null;
    entry?: number | null;
    fee?: number | null;
    actions?: number | null;
    censored?: string | null;
    goneAt?: number | null;
    goneTip?: number | null;
  }
  const arrived = (txid: number, a: Arrival) =>
    pool.query(
      `INSERT INTO mempool_tx (txid, first_seen, entry_height, first_polled_at, span_id,
                               censored_reason, fee_zat, logical_actions, gone_at, gone_tip_height)
       VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9)`,
      [
        id(txid),
        a.at,
        a.entry === undefined ? 99 : a.entry,
        a.at ?? NOON,
        a.censored ?? null,
        a.fee === undefined ? 10_000 : a.fee,
        a.actions === undefined ? 2 : a.actions,
        a.goneAt ?? null,
        a.goneTip ?? null,
      ],
    );

  /** Dense heights from 100, 200 a day, so older days pass the reorg depth. */
  const fillBlocks = (to: number) =>
    pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count, received_at)
       SELECT h, 'h' || h, 'p' || h, r, 1, 1, r
         FROM generate_series(100, $2::int) h,
              LATERAL (SELECT $1::bigint + ((h - 100) / 200) * 86400 + 60 + (h - 100) % 200 AS r) t
       ON CONFLICT DO NOTHING`,
      [DAY, to],
    );

  const stored = async (day: string) =>
    (await pool.query("SELECT * FROM mempool_wait_day WHERE day = $1::date", [day])).rows[0]!;
  const load = (fromTs = DAY, toTs = DAY + DAY_SECONDS) =>
    loadMempoolWaits(pool, { fromTs, toTs, interval: "day" }, DAY, NOON + DAY_SECONDS);

  it("covers a block only when it was watched, seen and indexed in time, and says why not", async () => {
    await span(NOON, NOON + 1_000);
    await span(NOON + 2_000, NOON + 3_000);
    await block(100, NOON + 100, NOON + 100);
    // (a): the watch must have run for the 15 s before it, and through both its stamps.
    await block(101, NOON + 1_001, NOON + 1_000);
    await block(102, NOON + 1_500, null);
    await block(103, NOON + 2_014, NOON + 2_014);
    await block(104, NOON + 2_015, NOON + 2_015);
    // Seen and stored, but another block was the tip by the next poll.
    await block(105, NOON + 2_100, null);
    // (b): stored 15 s after we saw it is covered, 16 s is the follower's lag.
    await block(106, NOON + 2_215, NOON + 2_200);
    await block(107, NOON + 2_316, NOON + 2_300);
    await block(108, null, NOON + 2_400);
    // One transaction each, two where a count could be taken for a block count.
    for (let h = 100; h <= 108; h += 1) await mined(h, h);
    await mined(205, 105);

    await computeMempoolWaitDay(pool, DAY, NOON + 3_000);
    expect(await stored("2026-12-10")).toMatchObject({
      first_height: 100,
      last_height: 108,
      blocks: 9,
      blocks_covered: 3, // 100, 104, 106
      blocks_tip_not_seen: 1,
      blocks_not_watching: 3, // 101, 102, 103
      blocks_late_indexing: 1,
      blocks_no_stamp: 1,
      txs: 10,
      txs_covered: 3,
      txs_tip_not_seen: 2,
      txs_not_watching: 3,
      txs_late_indexing: 1,
      txs_no_stamp: 1,
      unseen: 3,
    });
  });

  it("makes every covered transaction exactly one of measured, unseen, censored, inconsistent", async () => {
    await span(DAY, DAY + DAY_SECONDS - 1);
    await block(100, NOON, NOON);
    await block(101, NOON + 75, NOON + 75);
    const rows: [number, Arrival | null][] = [
      [1, { at: NOON + 40, entry: 100 }], // measured: 35 s, next block
      [2, { at: NOON - 25, entry: 99 }], // measured: 100 s, two blocks
      [3, { at: NOON + 78, entry: 100 }], // 3 s after: one clock's rounding, 0 s
      [4, null], // unseen
      [5, { at: NOON + 40, entry: 100, censored: "present-before-watch" }],
      [6, { at: null, entry: 100, censored: "no-node-time" }],
      [7, { at: NOON + 79, entry: 100 }], // 4 s after its block: inconsistent
      [8, { at: NOON + 40, entry: 101 }], // arrived at the height that mined it
      [9, { at: NOON + 40, entry: null }],
    ];
    for (const [n, a] of rows) {
      await mined(n, 101, n === 2 ? "mixed" : "transparent");
      if (a !== null) await arrived(n, a);
    }
    await computeMempoolWaitDay(pool, DAY, NOON + 100);
    expect(await stored("2026-12-10")).toMatchObject({
      txs: 9,
      txs_covered: 9,
      measured: 3,
      unseen: 1,
      censored: 2,
      inconsistent: 3,
    });
    const { rows: cells } = await pool.query(
      "SELECT kind, wait_s, blocks_waited, txs FROM mempool_wait_daily ORDER BY wait_s",
    );
    expect(cells).toEqual([
      { kind: "transparent", wait_s: 0, blocks_waited: 1, txs: 1 },
      { kind: "transparent", wait_s: 35, blocks_waited: 1, txs: 1 },
      { kind: "mixed", wait_s: 100, blocks_waited: 2, txs: 1 },
    ]);
  });

  it("ends a wait when our node's tip was seen, not when the index stored the block", async () => {
    await span(DAY, DAY + DAY_SECONDS - 1);
    await block(100, NOON + 12, NOON);
    await mined(1, 100);
    await arrived(1, { at: NOON - 30 });
    await computeMempoolWaitDay(pool, DAY, NOON + 100);
    const { rows } = await pool.query("SELECT wait_s FROM mempool_wait_daily");
    expect(rows).toEqual([{ wait_s: 30 }]);
  });

  it("tiers fees at 1,000 and 5,000 per action, over at least two actions, as the buckets do", async () => {
    const tierOf: Record<FeeConventionBucket, MempoolFeeTier> = {
      zero: "under-1000",
      "below-400": "under-1000",
      "below-1000": "under-1000",
      "at-1000": "1000-4999",
      "below-5000": "1000-4999",
      "at-5000": "5000-plus",
      "above-5000": "5000-plus",
    };
    const cases: [fee: number | null, actions: number | null, tier: MempoolFeeTier][] = [
      [1_999, 1, "under-1000"], // two actions are charged for one
      [2_000, 1, "1000-4999"],
      [9_999, 0, "1000-4999"],
      [10_000, 1, "5000-plus"],
      [2_999, 3, "under-1000"],
      [3_000, 3, "1000-4999"],
      [14_999, 3, "1000-4999"],
      [15_000, 3, "5000-plus"],
      [0, 2, "under-1000"],
      [10_000, null, "unknown"],
      [null, 2, "unknown"],
    ];
    await span(DAY, DAY + DAY_SECONDS - 1);
    await block(100, NOON, NOON);
    for (const [i, [fee, actions, tier]] of cases.entries()) {
      await mined(i, 100);
      // The wait names the case: one row each.
      await arrived(i, { at: NOON - i, fee, actions });
      const bucket = fee === null || actions === null ? null : feeConventionBucket(fee, actions);
      expect(bucket === null ? "unknown" : tierOf[bucket]).toBe(tier);
    }
    await computeMempoolWaitDay(pool, DAY, NOON + 100);
    const { rows } = await pool.query<{ fee_tier: string }>(
      "SELECT fee_tier FROM mempool_wait_daily ORDER BY wait_s",
    );
    expect(rows.map((r) => r.fee_tier)).toEqual(cases.map((c) => c[2]));
  });

  it("gives percentile_disc's percentiles over the window, per group, and none under the sample", async () => {
    await span(DAY, DAY + 2 * DAY_SECONDS - 1);
    // Two days with different waits: a median of medians would be another number.
    const tiers = [1_500, 5_000, 12_000];
    let n = 0;
    for (let b = 0; b < 40; b += 1) {
      const at = NOON + (b < 25 ? b * 100 : DAY_SECONDS + b * 100);
      await block(100 + b, at, at);
      for (let i = 0; i < 31; i += 1) {
        n += 1;
        await mined(n, 100 + b, i % 5 === 0 ? "shielded" : "transparent");
        await arrived(n, {
          at: at - ((n * 37) % (b < 25 ? 60 : 400)),
          entry: 99 + b - (n % 3),
          fee: i === 0 ? tiers[0]! : tiers[1 + (i % 2)]!,
        });
      }
    }
    await computeMempoolWaitDay(pool, DAY, NOON + 2 * DAY_SECONDS);
    await computeMempoolWaitDay(pool, DAY + DAY_SECONDS, NOON + 2 * DAY_SECONDS);
    const { waits, points, tail } = await load(DAY, DAY + 2 * DAY_SECONDS);

    const direct = async (where: string) =>
      (
        await pool.query(
          `SELECT count(*)::int AS transactions,
                  percentile_disc(0.1) WITHIN GROUP (ORDER BY w)::int AS "p10Seconds",
                  percentile_disc(0.5) WITHIN GROUP (ORDER BY w)::int AS "medianSeconds",
                  percentile_disc(0.9) WITHIN GROUP (ORDER BY w)::int AS "p90Seconds",
                  percentile_disc(0.99) WITHIN GROUP (ORDER BY w)::int AS "p99Seconds",
                  count(*) FILTER (WHERE bw = 1)::int AS "nextBlock",
                  count(*) FILTER (WHERE bw <= 2)::int AS "withinTwoBlocks"
             FROM (SELECT s.seen_at - m.first_seen AS w, b.height - m.entry_height AS bw, x.kind,
                          m.fee_zat / 2 AS per_action, b.height
                     FROM tx x JOIN block b ON b.height = x.block_height
                     JOIN mempool_tip_seen s ON s.hash = b.hash
                     JOIN mempool_tx m ON m.txid = x.txid) j
            WHERE ${where}`,
        )
      ).rows[0];
    expect(waits.overall).toEqual(await direct("true"));
    expect(waits.overall.transactions).toBe(1_240);
    expect(waits.overall.p99Seconds).not.toBeNull();
    // The 99th needs a thousand: every smaller group states the others without it.
    const without99 = async (where: string) => ({ ...(await direct(where)), p99Seconds: null });
    expect(waits.byKind.shielded).toEqual(await without99("kind = 'shielded'"));
    expect(waits.byFeeTier["5000-plus"]).toEqual(await without99("per_action >= 5000"));
    expect(points.map((p) => p.overall)).toEqual([
      await without99("height < 125"),
      await without99("height >= 125"),
    ]);
    expect(points.map((p) => p.periodStart)).toEqual([DAY, DAY + DAY_SECONDS]);
    // Forty transactions in the lowest tier: counted, with no percentile.
    expect(waits.byFeeTier["under-1000"]).toMatchObject({
      transactions: 40,
      p10Seconds: null,
      medianSeconds: null,
      p90Seconds: null,
      p99Seconds: null,
    });
    // The slow end is counted from the same transactions, whatever the sample's size.
    const slow = async (seconds: number) =>
      (
        await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM tx x JOIN block b ON b.height = x.block_height
             JOIN mempool_tip_seen s ON s.hash = b.hash JOIN mempool_tx m ON m.txid = x.txid
            WHERE s.seen_at - m.first_seen > $1`,
          [seconds],
        )
      ).rows[0]!.n;
    expect(tail.over).toEqual(await Promise.all([60, 300, 600, 1_800, 3_600].map(slow)));
    expect(tail.over[0]).toBeGreaterThan(tail.over[1]!);
    expect(await slow(tail.longestSeconds!)).toBe(0);
    expect(await slow(tail.longestSeconds! - 1)).toBeGreaterThan(0);
    // A month is computed over its transactions too.
    const month = await loadMempoolWaits(
      pool,
      { fromTs: DAY, toTs: DAY + 2 * DAY_SECONDS, interval: "month" },
      DAY,
      NOON,
    );
    expect(month.points).toEqual([
      { periodStart: Date.parse("2026-12-01T00:00:00Z") / 1000, overall: waits.overall },
    ]);
    // Over a thousand rows one at a time: about 5 s.
  }, 30_000);

  it("counts what never mined by the day it arrived, and waits for the index before saying so", async () => {
    await span(DAY, DAY + DAY_SECONDS - 1);
    await block(100, NOON, NOON);
    await mined(1, 100);
    await arrived(1, { at: NOON - 10, goneAt: NOON, goneTip: 100 });
    await arrived(2, { at: NOON - 10, goneAt: NOON + 5, goneTip: 100 }); // dropped
    await arrived(3, { at: NOON - 10 }); // still held
    await arrived(4, { at: NOON - 10, goneAt: NOON + 80, goneTip: 101 }); // block 101 not indexed
    await arrived(5, { at: NOON - 10, fee: 2_000, goneAt: NOON + 5, goneTip: 100 });
    // Arrived while nobody watched, and on another day: in neither count.
    await arrived(6, { at: NOON - 10, censored: "present-before-watch" });
    await arrived(7, { at: DAY - 5 });
    await computeMempoolWaitDay(pool, DAY, NOON + 100);
    const { waits } = await load();
    expect(waits.arrivals).toEqual({ seen: 5, leftUnmined: 2, stillHeld: 2 });
    expect(waits.arrivalsByFeeTier["1000-4999"]).toEqual({ seen: 1, leftUnmined: 1, stillHeld: 0 });
    expect(waits.overall.transactions).toBe(1);
  });

  it("takes a day's blocks from the chain by our own clock, whatever the recorder saw", async () => {
    const D2 = DAY + DAY_SECONDS;
    await span(DAY + 100, DAY + 200);
    await block(98, DAY - 60, null);
    await block(99, null, null); // no stamp: with the block below it
    await block(100, DAY + 1, null); // long before the recorder started
    await block(101, DAY + 150, DAY + 150);
    await block(102, D2 - 1, null);
    await block(103, null, null);
    await block(104, D2, null);
    await block(105, D2 + 10, null);
    await computeMempoolWaitDay(pool, DAY, D2 + 100);
    await computeMempoolWaitDay(pool, D2, D2 + 100);
    expect(await stored("2026-12-10")).toMatchObject({
      first_height: 100,
      last_height: 103,
      blocks: 4,
      blocks_covered: 1,
      blocks_no_stamp: 1,
    });
    expect(await stored("2026-12-11")).toMatchObject({ first_height: 104, last_height: 105 });
    // A day no block was stored on is empty, and hands the walk on.
    await computeMempoolWaitDay(pool, D2 + DAY_SECONDS, D2 + DAY_SECONDS + 5);
    expect(await stored("2026-12-12")).toMatchObject({
      first_height: 106,
      last_height: 105,
      blocks: 0,
    });
  });

  it("recomputes yesterday when a reorg replaces its blocks", async () => {
    const D2 = DAY + DAY_SECONDS;
    await span(DAY, D2 + DAY_SECONDS);
    await block(100, D2 - 300, D2 - 300);
    await block(101, D2 - 100, D2 - 100);
    await block(102, D2 + 100, D2 + 100);
    await mined(1, 101);
    await arrived(1, { at: D2 - 130, entry: 100 });
    let now = D2 + 200;
    const tracker = new MempoolWaitTracker({
      pool,
      network: "mainnet",
      pacer,
      log: (m) => {
        throw new Error(m);
      },
      now: () => now * 1000,
    });
    await tracker.refresh();
    expect((await load()).waits.overall.transactions).toBe(1);

    // The follower rolls back to 100 and stores the other branch today: the transaction moves on.
    await pool.query("DELETE FROM block WHERE height > 100");
    await block(101, D2 + 210, D2 + 210, 1);
    await mined(1, 101);
    now = D2 + 300;
    await tracker.refresh();
    expect(await stored("2026-12-10")).toMatchObject({ last_height: 100, measured: 0 });
    expect(await stored("2026-12-11")).toMatchObject({ first_height: 101, measured: 1 });
    const { rows } = await pool.query(
      "SELECT day::text AS day, wait_s FROM mempool_wait_daily ORDER BY day",
    );
    expect(rows).toEqual([{ day: "2026-12-11", wait_s: 340 }]);
  });

  it("computes the newest three days, and any not final, outdated or no longer contiguous", async () => {
    const at = (d: number) => DAY + d * DAY_SECONDS;
    await span(DAY, at(9));
    for (let d = 0; d < 9; d += 1) await block(100 + 200 * d, at(d) + 60, null);
    await fillBlocks(1_790);
    const now = at(8) + 3_600;
    expect(await mempoolWaitDaysToCompute(pool, now)).toEqual(
      Array.from({ length: 9 }, (_, d) => at(d)),
    );
    const tracker = new MempoolWaitTracker({
      pool,
      network: "mainnet",
      pacer,
      log: () => {},
      now: () => now * 1000,
    });
    expect(await tracker.refresh()).toEqual({ computed: 9, aborted: false });
    expect(await mempoolWaitDaysToCompute(pool, now)).toEqual([at(6), at(7), at(8)]);
    const { rows } = await pool.query(
      "SELECT day::text AS d FROM mempool_wait_day WHERE NOT final",
    );
    // Today, and yesterday: over, but not yet past the reorg depth.
    expect(rows.map((r) => r.d).sort()).toEqual(["2026-12-17", "2026-12-18"]);
    expect(await loadMempoolWaitFrame(pool)).toEqual({
      recordingSince: DAY,
      newestFinalDay: at(6),
    });

    await pool.query("UPDATE mempool_wait_day SET definition_version = 0 WHERE day = '2026-12-11'");
    await pool.query("UPDATE mempool_wait_day SET final = false WHERE day = '2026-12-12'");
    await pool.query(
      "UPDATE mempool_wait_day SET first_height = first_height + 1 WHERE day = '2026-12-14'",
    );
    expect(await mempoolWaitDaysToCompute(pool, now)).toEqual([1, 2, 4, 6, 7, 8].map((d) => at(d)));
  });

  it("computes an old day again, daily and a few at a time, while a transaction is held", async () => {
    const at = (d: number) => DAY + d * DAY_SECONDS;
    await span(DAY, at(12));
    await fillBlocks(2_490);
    // One held since each of the first seven days; two days after them with none.
    for (let d = 0; d < 7; d += 1) await arrived(500 + d, { at: at(d) + 100 });
    let clock = at(11) + 3_600;
    const tracker = new MempoolWaitTracker({
      pool,
      network: "mainnet",
      pacer,
      log: () => {},
      now: () => clock * 1000,
    });
    const due = () => mempoolWaitDaysToCompute(pool, clock);
    await tracker.refresh();
    expect(await due()).toEqual([9, 10, 11].map(at));
    const held = async (d: number) => (await load(at(d), at(d + 1))).waits.arrivals;
    expect(await held(0)).toEqual({ seen: 1, leftUnmined: 0, stillHeld: 1 });

    // Days after they arrived, one is mined and one dropped.
    await mined(500, 2_400);
    await pool.query("UPDATE mempool_tx SET gone_at = $2, gone_tip_height = 2400 WHERE txid = $1", [
      id(501),
      at(11) + 3_700,
    ]);
    clock = at(12) + 3_600;
    expect(HELD_RECHECKS_PER_PASS).toBe(5);
    expect(await due()).toEqual([0, 1, 2, 3, 4, 10, 11, 12].map(at));
    await tracker.refresh();
    expect(await held(0)).toEqual({ seen: 1, leftUnmined: 0, stillHeld: 0 });
    expect(await held(1)).toEqual({ seen: 1, leftUnmined: 1, stillHeld: 0 });
    // The ones still held wait a day; the two left over come next, then none.
    expect(await due()).toEqual([5, 6, 10, 11, 12].map(at));
    clock += 600;
    await tracker.refresh();
    expect(await due()).toEqual([10, 11, 12].map(at));

    // A day later, the longest uncomputed first, and the two settled days never again.
    clock = at(13) + 3_600;
    expect(await due()).toEqual([2, 3, 4, 11, 12, 13].map(at));
    clock += 600;
    expect(await due()).toEqual([2, 3, 4, 5, 6, 11, 12, 13].map(at));
    await pool.query("UPDATE mempool_arrival_daily SET still_held = 1 WHERE day = '2026-12-11'");
    expect(await due()).toEqual([1, 2, 3, 4, 5, 11, 12, 13].map(at));
    await pool.query("UPDATE mempool_wait_day SET computed_at = 1 WHERE day = '2026-12-16'");
    expect(await due()).toEqual([1, 2, 3, 4, 6, 11, 12, 13].map(at));
  });

  it("keeps the stored day when a recompute fails", async () => {
    await span(DAY, DAY + DAY_SECONDS);
    await block(100, NOON, NOON);
    await computeMempoolWaitDay(pool, DAY, NOON + 10);
    // A hole in the heights: the parts cannot add up to the chain.
    await block(102, NOON + 100, NOON + 100);
    await expect(computeMempoolWaitDay(pool, DAY, NOON + 200)).rejects.toThrow(/classified of/);
    expect(await stored("2026-12-10")).toMatchObject({ last_height: 100, blocks: 1 });
  });

  it("serves the site the default week as domain figures", async () => {
    await span(DAY, DAY + DAY_SECONDS);
    const body = (await (
      await chartSeriesRoutes(undefined, pool).request(MEMPOOL_WAITS_PATH)
    ).json()) as MempoolWaits;
    expect(isMempoolWaits(body)).toBe(true);
    // Recorded, but nothing computed yet: absent, never zeros.
    expect(body).toMatchObject({ recordingSince: DAY, daysFinal: 0, coverage: null });
  });

  it("reads block and tx by their keys, never end to end", async () => {
    const client = await pool.connect();
    try {
      // On a small table the planner prefers a scan; off, one remains only where no index serves.
      await client.query("SET enable_seqscan = off");
      const plans: [string, unknown[]][] = [
        [BLOCK_STATES_SQL, [100, 200, DAY, DAY + DAY_SECONDS]],
        [DAY_WAITS_SQL, [100, 200, DAY, DAY + DAY_SECONDS]],
        [DAY_TXS_SQL, [100, 200]],
        [DAY_ARRIVALS_SQL, [DAY, DAY + DAY_SECONDS, 200]],
        [NEXT_DAY_HEIGHT_SQL, [100, DAY + DAY_SECONDS]],
      ];
      for (const [sql, params] of plans) {
        const { rows } = await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${sql}`, params);
        const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
        expect(plan).not.toMatch(/Seq Scan on (block|tx|mempool_tx)\b/);
        // Bounded by its key, not a whole index walked under another order.
        expect(plan).toMatch(/Index Cond: .*(height|txid|first_polled_at)/);
      }
    } finally {
      client.release(true);
    }
  });
});
