import { readFileSync } from "node:fs";
import type { Hono } from "hono";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FxPort } from "../fx-rates";
import { analyticsRoutes, FEES_24H_PATH, TX_COUNTS_PATH } from "../analytics-routes";
import { MemoryStorePort } from "../crosschain-store";
import { PostgresChainStore } from "../postgres-chain-store";
import { v1SeriesRoutes } from "../v1/analytics-series";
import { reorgHistoryReader } from "../v1/reorg-history";
import { v1Routes } from "../v1/routes";
import { PostgresAnalyticsData } from "../v1/windowed/data";
import { windowedAnalyticsRoutes } from "../v1/windowed/routes";
import { documentedExample, shapeOf } from "./support/documented-shape";
import { at, chainBlock, freshDatabase, type Template } from "./support/rollup-chain";

/**
 * The figures `/v1` shares with the site's own routes, over a real chain and the follower's own
 * rollup pass: the same numbers on both, the height or time read with them, and what is withheld
 * while the tables behind them are not whole.
 *
 *   TEST_DATABASE_URL=postgres://test:test@127.0.0.1:55434/test \
 *     npx vitest run --no-file-parallelism server/__tests__/v1-additions-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const NOW = Math.floor(Date.now() / 1000);
const TOP = 9;
const FIRST_DAY = at("2026-08-30T00:00:00");

/** Height 0 to 9: two August blocks, six over three September days, and two in the last day. */
const CHAIN: [number, Template][] = [
  [at("2026-08-30T12:00:00"), "coinbase"],
  [at("2026-08-31T23:59:00"), "shielded"],
  [at("2026-09-01T00:00:00"), "mixed"],
  [at("2026-09-01T10:00:00"), "ironwood"],
  [at("2026-09-02T10:00:00"), "sprout"],
  [at("2026-09-02T11:00:00"), "mixed"],
  [at("2026-09-03T10:00:00"), "shielded"],
  [at("2026-09-03T23:59:59"), "mixed"],
  [NOW - 7_200, "shielded"],
  [NOW - 600, "coinbase"],
];

describeDb("the additions to /v1 over a real chain", () => {
  let url: string;
  let pool: Pool;
  let store: PostgresChainStore;

  beforeAll(async () => {
    url = await freshDatabase(DATABASE_URL!, "explorer_v1_additions_test");
    pool = new Pool({ connectionString: url, max: 6 });
    await pool.query(readFileSync("./server/schema.sql", "utf8"));
    store = new PostgresChainStore(pool);
    for (const [height, [time, template]] of CHAIN.entries()) {
      await store.ingestBlock(chainBlock({ height, time, template }));
    }
    await pool.query("UPDATE block SET total_fee_zat = 45000 WHERE height = 8");
    await store.refreshRollups();
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  const getJson = async (app: Hono, path: string) => {
    const res = await app.request(path);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return JSON.parse(text);
  };
  // New per call: each holds its own memo, and these tests change the tables under it.
  const site = () => analyticsRoutes(url);
  const series = () => v1SeriesRoutes({ pool, ironwoodActivationHeight: 3_428_143 });

  describe("/v1/analytics/records transactionsByKind", () => {
    beforeEach(async () => {
      await pool.query("DELETE FROM chain_rollup_dirty");
      await pool.query("DELETE FROM chain_rollup_fill");
    });
    const records = () => getJson(series(), "/v1/analytics/records");

    it("equals a count of the transactions themselves, and the site's own totals", async () => {
      const { rows } = await pool.query<{ kind: string; n: number }>(
        "SELECT kind, count(*)::int AS n FROM tx WHERE block_height IS NOT NULL GROUP BY kind",
      );
      const n = Object.fromEntries(rows.map((r) => [r.kind, r.n]));
      const { rows: ways } = await pool.query<{ direction: string; n: number }>(
        "SELECT direction, count(*)::int AS n FROM tx WHERE kind = 'mixed' GROUP BY direction",
      );
      const way = Object.fromEntries(ways.map((r) => [r.direction, r.n]));
      const t = (await records()).data.transactionsByKind;
      expect(documentedExample("/v1/analytics/records").data.transactionsByKind.basis).toBe(
        t.basis,
      );
      expect(shapeOf(documentedExample("/v1/analytics/records").data.transactionsByKind)).toEqual(
        shapeOf(t),
      );
      expect(t).toEqual({
        basis: expect.stringMatching(/coinbase is counted/),
        coveredThroughHeight: TOP,
        total: n.transparent! + n.mixed! + n.shielded! + n.coinbase!,
        transparent: n.transparent,
        mixed: n.mixed,
        fullyShielded: n.shielded,
        coinbase: CHAIN.length,
        mixedByDirection: {
          shielding: way.shielding ?? 0,
          unshielding: way.unshielding ?? 0,
          indeterminate: way.indeterminate ?? 0,
        },
      });

      const own = await getJson(site(), TX_COUNTS_PATH);
      expect(own).toEqual({
        coinbase: n.coinbase,
        mixed: n.mixed,
        shielded: n.shielded,
        transparent: n.transparent,
        ...way,
        all: t.total,
      });
      // Kinds, then directions, each by name, then the sum: the order the page has always read.
      expect(Object.keys(own)).toEqual([
        "coinbase",
        "mixed",
        "shielded",
        "transparent",
        ...Object.keys(way).sort(),
        "all",
      ]);
    });

    it("states the height the counts reach, not the tip the follower has moved on to", async () => {
      const client = new Pool({ connectionString: url, max: 1 });
      try {
        await client.query(
          `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
           VALUES ($1, 'next', 'prev', $2, 1000, 1)`,
          [TOP + 1, NOW],
        );
        await client.query("INSERT INTO chain_rollup_dirty VALUES ($1, $1)", [NOW]);
        const t = (await records()).data.transactionsByKind;
        // The new block's own mark is no repair: the counts through the last pass still hold.
        expect(t.coveredThroughHeight).toBe(TOP);
      } finally {
        await client.query("DELETE FROM block WHERE height = $1", [TOP + 1]);
        await client.end();
      }
    });

    it.each([
      [
        "a repair of old days is waiting",
        () =>
          pool.query("INSERT INTO chain_rollup_dirty VALUES ($1, $1)", [at("2026-09-01T10:00:00")]),
        () => pool.query("DELETE FROM chain_rollup_dirty"),
      ],
      [
        "a rebuild has not finished",
        () => pool.query("INSERT INTO chain_rollup_fill VALUES (TRUE, 0, 1, 0, NULL)"),
        () => pool.query("DELETE FROM chain_rollup_fill"),
      ],
      [
        "the tables do not hold every block from the first",
        () =>
          pool.query(`UPDATE chain_day_network SET blocks = blocks - 1 WHERE ts = ${FIRST_DAY}`),
        () =>
          pool.query(`UPDATE chain_day_network SET blocks = blocks + 1 WHERE ts = ${FIRST_DAY}`),
      ],
      [
        "the kinds and the blocks were counted at different times",
        () => pool.query("UPDATE chain_tx_kind_count SET txs = txs + 1 WHERE kind = 'coinbase'"),
        () => pool.query("UPDATE chain_tx_kind_count SET txs = txs - 1 WHERE kind = 'coinbase'"),
      ],
      [
        "nothing has been counted",
        () => pool.query("ALTER TABLE chain_tx_kind_count RENAME TO set_aside"),
        () => pool.query("ALTER TABLE set_aside RENAME TO chain_tx_kind_count"),
      ],
    ])("is withheld while %s, and the records stand", async (_why, open, close) => {
      await open();
      try {
        const body = await records();
        expect(body.data.transactionsByKind).toBeNull();
        expect(body.unknowns["data.transactionsByKind"]).toBe("unmeasured");
        expect(body.data.fees.transaction.considered).toBeGreaterThan(0);
      } finally {
        await close();
      }
      expect((await records()).data.transactionsByKind, "nothing else withheld it").not.toBeNull();
    });
  });

  describe("/v1/analytics/fees last24h", () => {
    it("is the site's own rolling total, with its coverage and time", async () => {
      const { rows } = await pool.query<{ zat: string; covered: number; total: number }>(
        `SELECT sum(total_fee_zat) AS zat, count(total_fee_zat)::int AS covered,
                count(*)::int AS total FROM block WHERE height IN (8, 9)`,
      );
      const want = {
        zat: Number(rows[0]!.zat),
        blocksCovered: rows[0]!.covered,
        blocksTotal: rows[0]!.total,
      };
      expect(want.zat).toBeGreaterThan(0);
      expect(await getJson(site(), FEES_24H_PATH)).toEqual(want);
      const { last24h } = (await getJson(series(), "/v1/analytics/fees")).data;
      expect(last24h).toMatchObject(want);
      expect(shapeOf(documentedExample("/v1/analytics/fees").data.last24h)).toEqual(
        shapeOf(last24h),
      );
      expect(last24h.zec).toMatch(/^0\.\d{8}$/);
      expect(Math.abs(last24h.asOf - NOW)).toBeLessThan(120);
    });

    it("says how many blocks it leaves out, and is null when it covers none", async () => {
      const { rows } = await pool.query<{ height: number; fee: string | null }>(
        "SELECT height, total_fee_zat AS fee FROM block WHERE height IN (8, 9) ORDER BY height",
      );
      const setFees = (fees: (string | null)[]) =>
        Promise.all(
          fees.map((fee, i) =>
            pool.query("UPDATE block SET total_fee_zat = $1 WHERE height = $2", [fee, 8 + i]),
          ),
        );
      try {
        await setFees([rows[0]!.fee, null]);
        const some = await getJson(series(), "/v1/analytics/fees");
        expect(some.data.last24h).toMatchObject({ blocksCovered: 1, blocksTotal: 2 });
        await setFees([null, null]);
        await setFees(["9000000000000000", "9000000000000000"]);
        const past = await getJson(series(), "/v1/analytics/fees");
        expect(past.data.last24h, "a sum past 2^53 is refused").toBeNull();
        await setFees([null, null]);
        const none = await getJson(series(), "/v1/analytics/fees");
        expect(none.data.last24h).toBeNull();
        expect(none.unknowns["data.last24h"]).toBe("unmeasured");
        expect(await getJson(site(), FEES_24H_PATH)).toBeNull();
      } finally {
        await setFees(rows.map((r) => r.fee));
      }
    });
  });

  it("reads the orphan rate and the weeks through the public summary", async () => {
    const since = NOW - 86_400;
    await pool.query("UPDATE reorg_observation SET observing_since = $1", [since]);
    await pool.query(
      `INSERT INTO reorg_event (detected_at, height, depth, orphaned_hash, replaced_by)
       VALUES ($1, 8, 1, 'gone', 'kept')`,
      [NOW - 7_100],
    );
    const app = v1Routes({
      store: new MemoryStorePort(),
      enabledProtocols: {},
      pool,
      reorgHistory: reorgHistoryReader(pool, "mainnet"),
    });
    const body = await getJson(app, "/v1/reorgs/summary");
    expect(body).toMatchObject({ observedCount: 1, deepestDepth: 1 });
    expect(body.orphanRate.windows[0]).toMatchObject({
      window: "24h",
      ratePct: 50,
      orphans: 1,
      blocks: 2,
    });
    expect(body.weeks.at(-1).partial).toBe(true);
    expect(body.weeks.reduce((s: number, w: { reorgs: number }) => s + w.reorgs, 0)).toBe(1);

    const documented = documentedExample("/v1/reorgs/summary");
    const week = body.weeks.at(-1);
    expect(shapeOf(documented.weeks)).toEqual(shapeOf([week]));
    expect(shapeOf(documented.orphanRate.windows)).toEqual(shapeOf(body.orphanRate.windows));
    expect(shapeOf(documented.orphanRate.days)).toEqual(shapeOf(body.orphanRate.days.slice(-1)));
    expect(Object.keys(documented)).toEqual(Object.keys(body).filter((k) => k !== "unknowns"));
  });

  describe("/v1/analytics/shielding-flow?basis=transaction", () => {
    const fx: FxPort = { offered: () => ["usd"], latest: () => 1, on: async () => 1 };
    const flow = (query: string) =>
      getJson(
        windowedAnalyticsRoutes({
          data: new PostgresAnalyticsData(pool, new MemoryStorePort(), fx),
        }),
        `/v1/analytics/shielding-flow?basis=transaction&${query}`,
      );
    /** Each transaction's own net over the days `[from, to)`, summed by sign from the rows. */
    async function byHand(from: string, to: string) {
      const { rows } = await pool.query<{ into: string; out: string }>(
        `WITH net AS (
           SELECT COALESCE(sapling_value_balance_zat, 0) + COALESCE(orchard_value_balance_zat, 0)
                + COALESCE(ironwood_value_balance_zat, 0) - COALESCE(sprout_vpub_net_zat, 0) AS n
             FROM tx WHERE kind <> 'coinbase' AND timestamp >= $1 AND timestamp < $2)
         SELECT COALESCE(sum(n) FILTER (WHERE n > 0), 0) AS into,
                COALESCE(-sum(n) FILTER (WHERE n < 0), 0) AS out FROM net`,
        [at(`${from}T00:00:00`), at(`${to}T00:00:00`)],
      );
      return { shielded: Number(rows[0]!.into), unshielded: Number(rows[0]!.out) };
    }
    const amounts = (b: {
      shielded: { amountZat: number };
      unshielded: { amountZat: number };
    }) => ({ shielded: b.shielded.amountZat, unshielded: b.unshielded.amountZat });

    it("sums the days of a window that starts mid-month, not its whole months", async () => {
      const body = await flow("from=2026-08-31&to=2026-09-03&interval=month");
      expect(amounts(body.data.totals)).toEqual(await byHand("2026-08-31", "2026-09-03"));
      expect(body.data.totals.unshielded.amountZat).toBeGreaterThan(0);
      expect(body.data.totals.daysCounted).toBe(3);
      expect(body.data.buckets.map((b: { periodStart: string }) => b.periodStart)).toEqual([
        "2026-08-01",
        "2026-09-01",
      ]);
      expect(amounts(body.data.buckets[1])).toEqual(await byHand("2026-09-01", "2026-09-03"));
      expect(body.data.buckets[1].daysCounted).toBe(2);
    });

    it("gives each day its own bucket, and one no row covers a reason instead of a zero", async () => {
      const body = await flow("from=2026-08-29&to=2026-09-05&interval=day");
      expect(
        body.data.buckets.map((b: { periodStart: string; daysCounted: number }) => [
          b.periodStart,
          b.daysCounted,
        ]),
      ).toEqual([
        ["2026-08-29", 0],
        ["2026-08-30", 1],
        ["2026-08-31", 1],
        ["2026-09-01", 1],
        ["2026-09-02", 1],
        ["2026-09-03", 1],
        ["2026-09-04", 0],
      ]);
      expect(amounts(body.data.buckets[4])).toEqual(await byHand("2026-09-02", "2026-09-03"));
      // A day of coinbase alone was counted, and nothing moved in it.
      expect(body.data.buckets[1]).toMatchObject({
        shielded: { amountZat: 0 },
        unshielded: { amountZat: 0 },
        netZat: 0,
      });
      expect(body.data.buckets[6]).toMatchObject({
        shielded: null,
        unshielded: null,
        netZat: null,
        netZec: null,
      });
      expect(body.unknowns["data.buckets.6.shielded"]).toBe("unmeasured");
      // Before the first day the table holds there was no transaction to count.
      expect(body.unknowns["data.buckets.0.shielded"]).toBe("nonexistent");
      expect(body.coverage.status).toBe("floor");
      expect(body.coverage.notes).toEqual([expect.stringMatching(/^1 day\(s\) in this window/)]);
    });

    it("says through which block its figures go, inside the window and not at the tip", async () => {
      const closed = await flow("from=2026-08-31&to=2026-09-03");
      expect(closed.data.coveredThroughHeight).toBe(5);
      expect(closed.indexed.height).toBe(TOP);
      const empty = await flow("from=2026-09-04&to=2026-09-06");
      expect(empty.data.coveredThroughHeight).toBeNull();
      expect(empty.unknowns["data.coveredThroughHeight"]).toBe("unmeasured");
    });

    it("does not call a day still that has transactions and no flow yet", async () => {
      const day = at("2026-09-02T00:00:00");
      const { rows } = await pool.query("SELECT * FROM chain_day_shielding_flow WHERE ts = $1", [
        day,
      ]);
      await pool.query("DELETE FROM chain_day_shielding_flow WHERE ts = $1", [day]);
      try {
        const body = await flow("from=2026-09-01&to=2026-09-04&interval=day");
        expect(body.data.buckets[1]).toMatchObject({ daysCounted: 0, shielded: null });
        expect(body.unknowns["data.buckets.1.shielded"]).toBe("unmeasured");
        expect(body.coverage.status).toBe("floor");
      } finally {
        await pool.query("INSERT INTO chain_day_shielding_flow VALUES ($1, $2, $3)", [
          rows[0].ts,
          rows[0].shielded_zat,
          rows[0].unshielded_zat,
        ]);
      }
    });

    it("refuses a bucket whose sum passes 2^53 zatoshi", async () => {
      const day = at("2026-09-02T00:00:00");
      const add =
        "UPDATE chain_day_shielding_flow SET shielded_zat = shielded_zat + $1 WHERE ts = $2";
      await pool.query(add, ["9100000000000000", day]);
      try {
        const body = await flow("from=2026-09-02&to=2026-09-03");
        expect(body.data.totals).toMatchObject({ daysCounted: 1, shielded: null, netZat: null });
        expect(body.data.totals.unshielded.amountZat).toBeGreaterThan(0);
        expect(body.unknowns["data.totals.shielded"]).toBe("omitted");
      } finally {
        await pool.query(add, ["-9100000000000000", day]);
      }
    });

    it("answers a window past 2038", async () => {
      const body = await flow("from=2026-01-01&to=2099-01-01");
      expect(body.coverage.status).toBe("partial");
      expect(body.data.totals.daysCounted).toBeGreaterThanOrEqual(5);
    });
  });
});
