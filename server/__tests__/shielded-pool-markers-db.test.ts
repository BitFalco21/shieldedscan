import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ARRIVAL_ALL_GROUP,
  groupMiners,
  shieldedCoinbasePoolOf,
  UNATTRIBUTED_GROUP,
} from "@/domain";
import { NU7_HEIGHT } from "@/domain/halving";
import { arrivalDaysToCompute, computeArrivalSpan, storeArrivalDay } from "../block-arrival";
import { loadMinerSeries, loadMiningPoolBlocks, loadMinersOverview } from "../miners-overview";
import { computeMiningDay, MINING_DAY_REVISION, miningDaysToCompute } from "../mining-daily";
import { markerParams, shieldedPoolSql } from "../shielded-pool-markers";

/**
 * Pools named on shielded coinbases by their own reviewed marker, on a real Postgres with the real
 * schemas: the SQL twin agrees with the domain's predicate block by block (heights in bounds, a tag
 * holding two pools' markers names nobody, a transparent payout is never named from its tag), the
 * day rows hold the named part beside the unchanged kind total, a day under another registry or
 * rule is recomputed, and every reader adds a pool's named blocks while the unnamed rest shrinks by
 * exactly those.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run server/__tests__/shielded-pool-markers-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_shielded_markers_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const DAY = 86_400;
/** 2026-11-01, 2026-11-02 ("today") and the day before. */
const D0 = Date.UTC(2026, 10, 1) / 1000;
const D1 = D0 + DAY;
const DM = D0 - DAY;
const NOW = D1 + 12 * 3600;

const ZMP = "t1Uo7EN1A3GN29UjQJbUFYvrhxQd6Gt7qdA";
const FOUNDRY = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";
const STRANGER = "t1StrangerAddressNotInAnyReviewedLabelXX";
const SLUICEY_TAG = `"🌸: Get Sluicey Yall sluicey.xyz`;

interface Fx {
  height: number;
  ts: number;
  kind: "transparent" | "shielded";
  address?: string;
  tag: string | null;
  /** Transparent: the stored miner reward. Shielded: what the coinbase paid into Orchard. */
  reward: number;
  fee: number;
  /** Shielded only: no coinbase indexed, so the reward is not measured. */
  unindexed?: boolean;
}

const BLOCKS: Fx[] = [
  // The day before: Poolin's marker in its bounds, Sluicey's one block too early.
  { height: 1_100_000, ts: DM + 100, kind: "shielded", tag: "/poolin.com/", reward: 7e8, fee: 10 },
  { height: 3_433_172, ts: DM + 200, kind: "shielded", tag: SLUICEY_TAG, reward: 6e8, fee: 20 },
  // D0.
  {
    height: 3_500_000,
    ts: D0 + 100,
    kind: "transparent",
    address: ZMP,
    tag: "🌸zecminingpool.com",
    reward: 1e8,
    fee: 1_000,
  },
  { height: 3_500_001, ts: D0 + 200, kind: "shielded", tag: SLUICEY_TAG, reward: 5e7, fee: 2_000 },
  {
    height: 3_500_002,
    ts: D0 + 300,
    kind: "shielded",
    tag: "🌸zecminingpool.com",
    reward: 6e7,
    fee: 3_000,
  },
  { height: 3_500_003, ts: D0 + 400, kind: "shielded", tag: "🌸", reward: 7e7, fee: 4_000 },
  // Two pools' markers in one tag: nobody.
  {
    height: 3_500_004,
    ts: D0 + 500,
    kind: "shielded",
    tag: `${SLUICEY_TAG} zecminingpool.com`,
    reward: 8e7,
    fee: 5_000,
  },
  // A transparent payout carrying a marker is named by its address, here nobody's.
  {
    height: 3_500_005,
    ts: D0 + 600,
    kind: "transparent",
    address: STRANGER,
    tag: SLUICEY_TAG,
    reward: 1e8,
    fee: 6_000,
  },
  // Poolin's marker past its last reviewed height.
  {
    height: 3_500_006,
    ts: D0 + 700,
    kind: "shielded",
    tag: "/poolin.com/",
    reward: 9e7,
    fee: 7_000,
  },
  // D1, today.
  { height: 3_501_000, ts: D1 + 100, kind: "shielded", tag: SLUICEY_TAG, reward: 5e7, fee: 8_000 },
  {
    height: 3_501_001,
    ts: D1 + 200,
    kind: "transparent",
    address: FOUNDRY,
    tag: "Foundry Zcash Pool",
    reward: 1e8,
    fee: 9_000,
  },
];

/** The miner's share of a block's fees, as consensus splits it from NU7. */
const minerFee = (b: Fx) => (b.height >= NU7_HEIGHT ? b.fee - Math.floor((b.fee * 6) / 10) : b.fee);
const domainPool = (b: Fx) =>
  shieldedCoinbasePoolOf({ minerKind: b.kind, coinbaseTag: b.tag, height: b.height });
const inDay = (d: number) => BLOCKS.filter((b) => b.ts >= d && b.ts < d + DAY);
const sum = (xs: Fx[], f: (b: Fx) => number) => xs.reduce((s, b) => s + f(b), 0);

describeDb("shielded coinbases named by their pool's marker", () => {
  let pool: Pool;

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
    for (const b of BLOCKS) {
      await pool.query(
        `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count, total_fee_zat,
                            miner_kind, miner_address, coinbase_tag, miner_reward_zat, received_at)
         VALUES ($1, $2, $3, $4, 1000, 1, $5, $6, $7, $8, $9, $10)`,
        [
          b.height,
          `h${b.height}`.padEnd(64, "0"),
          `p${b.height}`.padEnd(64, "0"),
          b.ts,
          b.fee,
          b.kind,
          b.address ?? null,
          b.tag,
          b.kind === "transparent" ? b.reward : null,
          b.ts + 10,
        ],
      );
      if (b.kind === "shielded" && !b.unindexed) {
        await pool.query(
          `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, size_bytes, version,
                           orchard_actions, orchard_value_balance_zat)
           VALUES ($1, $2, $3, TRUE, 'coinbase', 300, 5, 1, $4)`,
          [`cb${b.height}`.padEnd(64, "0"), b.height, b.ts, b.reward],
        );
      }
    }
    for (const d of [DM, D0, D1]) await computeMiningDay(pool, d, NOW);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("the SQL twin names exactly the pool the domain's predicate names, block by block", async () => {
    const { rows } = await pool.query<{ height: number; pool: string | null }>(
      `SELECT height,
              ${shieldedPoolSql({ kind: "miner_kind", tag: "coinbase_tag", height: "height" }, 1)} AS pool
         FROM block ORDER BY height`,
      markerParams(),
    );
    const expected = [...BLOCKS]
      .sort((a, b) => a.height - b.height)
      .map((b) => ({ height: b.height, pool: domainPool(b) }));
    expect(rows).toEqual(expected);
    // The fixture exercises every rule, not just a happy path.
    expect(expected.map((r) => r.pool)).toEqual([
      "poolin",
      null, // Sluicey's marker, a block before its first reviewed height
      null, // ZEC Mining Pool's address payout: transparent, never named from its tag
      "sluicey",
      "zec-mining-pool",
      null, // a bare 🌸
      null, // two pools' markers
      null, // a transparent payout carrying Sluicey's marker
      null, // Poolin's marker past its last reviewed height
      "sluicey",
      null,
    ]);
  });

  it("files the named part beside the day's shielded row, which keeps every shielded coinbase", async () => {
    const day = inDay(D0);
    const named = await pool.query<{ pool: string; blocks: number; reward: string; fee: string }>(
      `SELECT mining_pool AS pool, blocks, reward_zat::text AS reward, fee_zat::text AS fee
         FROM mining_day_shielded_pool WHERE day = '2026-11-01' ORDER BY mining_pool`,
    );
    const of = (p: string) => day.filter((b) => domainPool(b) === p);
    expect(named.rows).toEqual(
      ["sluicey", "zec-mining-pool"].map((p) => ({
        pool: p,
        blocks: of(p).length,
        reward: String(sum(of(p), (b) => b.reward)),
        fee: String(sum(of(p), minerFee)),
      })),
    );
    const shielded = day.filter((b) => b.kind === "shielded");
    const total = await pool.query<{ blocks: number; reward: string }>(
      `SELECT blocks, reward_zat::text AS reward FROM mining_day_payout
        WHERE day = '2026-11-01' AND kind = 'shielded'`,
    );
    expect(total.rows).toEqual([
      { blocks: shielded.length, reward: String(sum(shielded, (b) => b.reward)) },
    ]);
    // Transparent payouts are by address, the marker-carrying stranger included.
    const transparent = await pool.query<{ address: string }>(
      `SELECT address FROM mining_day_payout WHERE day = '2026-11-01' AND kind = 'transparent'
        ORDER BY address`,
    );
    expect(transparent.rows.map((r) => r.address)).toEqual([STRANGER, ZMP].sort());
  });

  it("recomputes a day computed under another marker registry or an older rule", async () => {
    const due = () => miningDaysToCompute(pool, DM - 5 * DAY, D1 + 5 * DAY, NOW);
    expect(await due()).not.toContain(DM);
    await pool.query("UPDATE mining_day SET marker_set = 'another' WHERE day = '2026-10-31'");
    expect(await due()).toContain(DM);
    await pool.query("UPDATE mining_day SET marker_set = NULL WHERE day = '2026-10-31'");
    expect(await due()).toContain(DM);
    await computeMiningDay(pool, DM, NOW);
    expect(await due()).not.toContain(DM);
    await pool.query("UPDATE mining_day SET revision = $1 WHERE day = '2026-10-31'", [
      MINING_DAY_REVISION - 1,
    ]);
    expect(await due()).toContain(DM);
    // A recompute replaces the named rows whole: no duplicate, no stale pool.
    await pool.query(
      `INSERT INTO mining_day_shielded_pool VALUES ('2026-10-31', 'stale', 1, 1, 0, 1, 1, 1)`,
    );
    await computeMiningDay(pool, DM, NOW);
    const { rows } = await pool.query<{ pool: string; blocks: number }>(
      "SELECT mining_pool AS pool, blocks FROM mining_day_shielded_pool WHERE day = '2026-10-31'",
    );
    expect(rows).toEqual([{ pool: "poolin", blocks: 1 }]);
    expect(await due()).not.toContain(DM);
  });

  it("adds a pool's named shielded coinbases to it, and the unnamed rest shrinks by exactly those", async () => {
    const o = await loadMinersOverview(pool, "7d", NOW);
    const g = groupMiners(o);
    const shielded = BLOCKS.filter((b) => b.kind === "shielded");
    expect(o.blocks).toBe(BLOCKS.length);
    expect(o.shieldedBlocks).toBe(shielded.length);
    const by = Object.fromEntries(g.pools.map((p) => [p.pool.id, p]));
    const named = (p: string) => shielded.filter((b) => domainPool(b) === p);
    // Sluicey: only marker blocks, no address.
    expect(by.sluicey).toMatchObject({
      blocks: named("sluicey").length,
      shieldedBlocks: named("sluicey").length,
      rewardZat: sum(named("sluicey"), (b) => b.reward),
    });
    expect(by.sluicey!.addresses).toEqual([]);
    // ZEC Mining Pool: its address and its marker blocks.
    expect(by["zec-mining-pool"]).toMatchObject({
      blocks: 1 + named("zec-mining-pool").length,
      shieldedBlocks: named("zec-mining-pool").length,
      rewardZat: 1e8 + sum(named("zec-mining-pool"), (b) => b.reward),
    });
    expect(by["zec-mining-pool"]!.addresses.map((a) => a.address)).toEqual([ZMP]);
    expect(by.poolin!.shieldedBlocks).toBe(1);
    // The unnamed rest is the shielded total less exactly the named blocks and reward.
    const unnamed = shielded.filter((b) => domainPool(b) === null);
    expect(g.unnamedShielded.blocks).toBe(unnamed.length);
    expect(g.unnamedShielded.rewardZat).toBe(sum(unnamed, (b) => b.reward));
    expect(g.unnamedShielded.feeZat).toBe(sum(unnamed, minerFee));
    // The pool partition covers every block once.
    const pooled = g.pools.reduce((s, p) => s + p.blocks, 0);
    expect(pooled + o.unattributed.blocks + g.unnamedShielded.blocks).toBe(o.blocks);
  });

  it("states a series' pool points with their named part, and the shielded group without it", async () => {
    const s = await loadMinerSeries(pool, "day", NOW);
    const at = (period: string, group: string) =>
      s.points.find((p) => p.period === period && p.group === group);
    expect(at("2026-11-01", "sluicey")).toMatchObject({
      blocks: 1,
      rewardZat: 5e7,
      shieldedBlocks: 1,
      shieldedRewardZat: 5e7,
    });
    expect(at("2026-11-01", "zec-mining-pool")).toMatchObject({
      blocks: 2,
      rewardZat: 1e8 + 6e7,
      shieldedBlocks: 1,
      shieldedRewardZat: 6e7,
    });
    // 🌸, the two-marker tag and Poolin's out-of-bounds marker stay unnamed.
    expect(at("2026-11-01", "shielded")).toMatchObject({ blocks: 3, rewardZat: 7e7 + 8e7 + 9e7 });
    expect(at("2026-11-01", "shielded")!.shieldedBlocks).toBeUndefined();
    for (const p of s.periods) {
      const listed = s.points
        .filter((x) => x.period === p.period)
        .reduce((n, x) => n + x.blocks, 0);
      expect(listed, p.period).toBe(p.blocks);
    }
    // A day every shielded coinbase of which is named has no shielded point at all.
    expect(at("2026-11-02", "shielded")).toBeUndefined();
    expect(at("2026-11-02", "sluicey")).toMatchObject({ blocks: 1, shieldedBlocks: 1 });
  });

  it("lists a pool's newest blocks, its marker-named shielded coinbases among them", async () => {
    const sluicey = await loadMiningPoolBlocks(pool, [], {}, "sluicey");
    expect(sluicey).toEqual([
      {
        height: 3_501_000,
        timestamp: D1 + 100,
        address: "",
        shieldedCoinbase: true,
        rewardZat: 5e7,
      },
      {
        height: 3_500_001,
        timestamp: D0 + 200,
        address: "",
        shieldedCoinbase: true,
        rewardZat: 5e7,
      },
    ]);
    const zmp = await loadMiningPoolBlocks(pool, [ZMP], {}, "zec-mining-pool");
    expect(zmp.map((b) => [b.height, b.address, b.rewardZat])).toEqual([
      [3_500_002, "", 6e7],
      [3_500_000, ZMP, 1e8],
    ]);
    // Without a marker pool only its addresses: the stranger's marker-carrying block never shows.
    expect((await loadMiningPoolBlocks(pool, [ZMP])).map((b) => b.height)).toEqual([3_500_000]);
  });

  it("groups block arrival by the marker too, and recomputes a day grouped under other labels", async () => {
    const cells = await computeArrivalSpan(pool, D0, D0 + DAY);
    const blocksOf = (g: string) => cells.find((c) => c.group === g)?.blocks;
    expect(blocksOf(ARRIVAL_ALL_GROUP)).toBe(inDay(D0).length);
    expect(blocksOf("sluicey")).toBe(1);
    expect(blocksOf("zec-mining-pool")).toBe(2);
    expect(blocksOf(UNATTRIBUTED_GROUP)).toBe(4);

    for (const d of [D0, D1]) {
      await storeArrivalDay(pool, d, await computeArrivalSpan(pool, d, d + DAY), NOW);
    }
    // Today and yesterday stay open; nothing older is missing. Newest first.
    expect(await arrivalDaysToCompute(pool, NOW + 2 * DAY, D0)).toEqual([D1 + 2 * DAY, D1 + DAY]);
    await pool.query(
      "UPDATE block_arrival_day SET label_revision = 'older' WHERE day = '2026-11-01'",
    );
    expect(await arrivalDaysToCompute(pool, NOW + 2 * DAY, D0)).toEqual([
      D1 + 2 * DAY,
      D1 + DAY,
      D0,
    ]);
  });
});
