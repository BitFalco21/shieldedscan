import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  minerNodeSoftware,
  ZAKURA_COINBASE_MARK,
  ZEBRA_COINBASE_MARK,
  type BlockMarks,
} from "@/domain";
import {
  BLOCK_MARKS_PATH,
  BLOCK_MARKS_WEEKS,
  blockMarkPool,
  blockMarksRoutes,
  loadBlockMarks,
  weekStartOf,
} from "../block-marks";

/**
 * Blocks by coinbase mark, on a real Postgres with the real chain schema: the marks matched in
 * `minerNodeSoftware`'s order (the blossom first), a pool named only by its reviewed payout
 * address, a shielded coinbase as its own row, the window and the complete weeks cut on UTC
 * boundaries, and the measured spacing over the window's own span.
 *
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/explorer \
 *     npx vitest run server/__tests__/block-marks-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_block_marks_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

describe("block-mark helpers", () => {
  it("starts a week on Monday 00:00 UTC", () => {
    // Wednesday 2 December 2026, 15:00 UTC.
    const wed = Date.UTC(2026, 11, 2, 15) / 1000;
    expect(new Date(weekStartOf(wed) * 1000).toISOString()).toBe("2026-11-30T00:00:00.000Z");
    const monday = Date.UTC(2026, 10, 30) / 1000;
    expect(weekStartOf(monday)).toBe(monday);
    const sunday = Date.UTC(2026, 10, 29, 23, 59) / 1000;
    expect(new Date(weekStartOf(sunday) * 1000).toISOString()).toBe("2026-11-23T00:00:00.000Z");
  });

  it("names a pool by its reviewed payout address only", () => {
    expect(blockMarkPool("transparent", "t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7")).toBe("viabtc");
    expect(blockMarkPool("transparent", "t1NotReviewedNotReviewedNotReviewed")).toBe(
      "unattributed",
    );
    expect(blockMarkPool("shielded", null)).toBe("shielded");
    expect(blockMarkPool(null, null)).toBe("unattributed");
    expect(blockMarkPool("unknown", null)).toBe("unattributed");
  });
});

const DAY = 86_400;
/** Wednesday 2 December 2026, 12:00 UTC: the read. */
const NOW = Date.UTC(2026, 11, 2, 12) / 1000;
const VIABTC = "t1MKn34KBa8Xh4g8qU8psibBXvURafphVn7";
const FOUNDRY = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";
const STRANGER = "t1StrangerStrangerStrangerStranger1";

interface Fx {
  height: number;
  ts: number;
  kind: "transparent" | "shielded" | null;
  address: string | null;
  tag: string | null;
}

const BLOCKS: Fx[] = [
  // Ten weeks back: outside the nine complete weeks drawn.
  {
    height: 10,
    ts: NOW - 70 * DAY,
    kind: "transparent",
    address: VIABTC,
    tag: ZEBRA_COINBASE_MARK,
  },
  // Monday 23 November, a complete week: one of each mark.
  {
    height: 20,
    ts: Date.UTC(2026, 10, 23, 1) / 1000,
    kind: "transparent",
    address: VIABTC,
    tag: `ViaBTC ${ZAKURA_COINBASE_MARK}`,
  },
  {
    height: 21,
    ts: Date.UTC(2026, 10, 24, 1) / 1000,
    kind: "transparent",
    address: FOUNDRY,
    tag: `Foundry Zcash Pool ${ZEBRA_COINBASE_MARK}`,
  },
  { height: 22, ts: Date.UTC(2026, 10, 29, 23) / 1000, kind: "shielded", address: null, tag: null },
  // A tag carrying both marks counts once, as Zakura, as `minerNodeSoftware` says.
  {
    height: 23,
    ts: NOW - 6 * DAY,
    kind: "transparent",
    address: STRANGER,
    tag: `${ZEBRA_COINBASE_MARK}${ZAKURA_COINBASE_MARK}`,
  },
  // This week, still running: in the seven-day window but in no complete week.
  { height: 30, ts: NOW - 2 * DAY, kind: "transparent", address: VIABTC, tag: ZEBRA_COINBASE_MARK },
  { height: 31, ts: NOW - DAY, kind: "transparent", address: VIABTC, tag: "no mark here" },
  { height: 32, ts: NOW - 3_600, kind: null, address: null, tag: null },
];

describeDb("block marks", () => {
  let pool: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.end();
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, TEST_DB) });
    await pool.query(readFileSync("server/schema-chain.sql", "utf8"));
    for (const b of BLOCKS) {
      await pool.query(
        `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count,
                            miner_kind, miner_address, coinbase_tag)
         VALUES ($1, $2, $3, $4, 1000, 1, $5, $6, $7)`,
        [
          b.height,
          `h${b.height}`.padEnd(64, "0"),
          `p${b.height}`.padEnd(64, "0"),
          b.ts,
          b.kind,
          b.address,
          b.tag,
        ],
      );
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("counts the seven-day window per pool and mark, in minerNodeSoftware's order", async () => {
    const m = (await loadBlockMarks(pool, NOW))!;
    const inWindow = BLOCKS.filter((b) => b.ts >= NOW - 7 * DAY && b.ts <= NOW);
    expect(m.totals.blocks).toBe(inWindow.length);
    const mark = (b: Fx) => minerNodeSoftware(b.tag) ?? "none";
    expect(m.totals.zakura).toBe(inWindow.filter((b) => mark(b) === "zakura").length);
    expect(m.totals.zebra).toBe(inWindow.filter((b) => mark(b) === "zebra").length);
    expect(m.totals.none).toBe(inWindow.filter((b) => mark(b) === "none").length);
    expect(m.pools.find((p) => p.pool === "viabtc")).toEqual({
      pool: "viabtc",
      blocks: 2,
      zakura: 0,
      zebra: 1,
      none: 1,
    });
    expect(m.pools.find((p) => p.pool === "unattributed")).toEqual({
      pool: "unattributed",
      blocks: 2,
      zakura: 1,
      zebra: 0,
      none: 1,
    });
    // The block range and the tip, and no address on the wire.
    expect(m.fromHeight).toBe(22);
    expect(m.toHeight).toBe(32);
    expect(m.tipHeight).toBe(32);
    expect(JSON.stringify(m)).not.toContain(STRANGER);
    expect(JSON.stringify(m)).not.toContain(VIABTC);
  });

  it("measures the spacing over the window's own span", async () => {
    const m = (await loadBlockMarks(pool, NOW))!;
    const inWindow = BLOCKS.filter((b) => b.ts >= NOW - 7 * DAY && b.ts <= NOW);
    const span = Math.max(...inWindow.map((b) => b.ts)) - Math.min(...inWindow.map((b) => b.ts));
    expect(m.spacingSeconds).toBeCloseTo(span / (inWindow.length - 1), 6);
  });

  it("draws complete UTC weeks only, Monday first, the current week left out", async () => {
    const m = (await loadBlockMarks(pool, NOW))!;
    const week = m.weeks.find((w) => w.weekStart === "2026-11-23");
    expect(week).toEqual({
      weekStart: "2026-11-23",
      fromHeight: 20,
      toHeight: 23,
      blocks: 4,
      zakura: 2,
      zebra: 1,
      none: 1,
    });
    expect(m.weeks.map((w) => w.weekStart)).not.toContain("2026-11-30");
    // The block ten weeks back is outside the nine weeks drawn.
    expect(m.weeks.every((w) => w.fromHeight > 10)).toBe(true);
    expect(m.weeks.length).toBeLessThanOrEqual(BLOCK_MARKS_WEEKS);
  });

  it("answers 503, never an empty week, when the window holds no block", async () => {
    const app = blockMarksRoutes({ pool, now: () => (NOW + 400 * DAY) * 1000 });
    const res = await app.request(BLOCK_MARKS_PATH);
    expect(res.status).toBe(503);
  });

  it("serves the loader's payload through the route", async () => {
    const app = blockMarksRoutes({ pool, now: () => NOW * 1000 });
    const res = await app.request(BLOCK_MARKS_PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as BlockMarks;
    expect(body.totals.blocks).toBe(5);
    expect(body.asOf).toBe(NOW);
  });
});
