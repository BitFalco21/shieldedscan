import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { QUANTUM_PATH, chartSeriesRoutes } from "../chart-series-routes";
import {
  computeSpendCost,
  loadKeyStatusDays,
  loadPostQuantumSince,
  loadQuantumChainAnalytics,
  recordKeyStatus,
  storeSpendCost,
} from "../quantum";

/**
 * The quantum tracker against a real Postgres: the key split adds up to the pool or is not stored,
 * one row per UTC day of the block read, the spend medians split by whether the one input is
 * post-quantum, and the post-quantum balance steps by hour.
 *
 *   TEST_DATABASE_URL=postgres://test:test@127.0.0.1:55433/test \
 *     npx vitest run --no-file-parallelism server/__tests__/quantum-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_quantum_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

/** 2026-12-17 03:00 UTC; blocks every 10 minutes from height 100. */
const T0 = 1_797_476_400;
const ts = (h: number) => T0 + (h - 100) * 600;
const NU8 = 105;
const txid = (name: string) => name.padEnd(64, "0");

describeDb("quantum tracker", () => {
  let pool: Pool;

  async function blocks(pool20: number) {
    for (let h = 100; h <= 110; h += 1) {
      await pool.query(
        `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count, transparent_pool_zat)
         VALUES ($1, $2, $3, $4, 1000, 1, $5)`,
        [h, `h${h}`.padEnd(64, "0"), `p${h}`.padEnd(64, "0"), ts(h), h === 110 ? pool20 : 0],
      );
      await pool.query(
        `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, size_bytes, version, fee_zat)
         VALUES ($1, $2, $3, true, 'coinbase', 100, 5, NULL)`,
        [txid(`cb${h}`), h, ts(h)],
      );
    }
  }

  async function tx(
    name: string,
    h: number,
    size: number,
    fee: number,
    ins: { lock?: string; value: number }[],
    outs: { lock?: string; value: number }[],
  ) {
    await pool.query(
      `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, size_bytes, version, fee_zat)
       VALUES ($1, $2, $3, false, 'transparent', $4, 7, $5)`,
      [txid(name), h, ts(h), size, fee],
    );
    for (const [io, list] of [
      ["in", ins],
      ["out", outs],
    ] as const) {
      for (const [ordinal, s] of list.entries()) {
        await pool.query(
          `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat, block_height, pq_lock)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [txid(name), io, ordinal, s.lock ? null : "t1x", s.value, h, s.lock ?? null],
        );
      }
    }
  }

  /** Spent A (6 of 10 left), never-spent B (5), 3 in other scripts, 7 net in post-quantum. */
  async function seed(poolZat = 21) {
    await blocks(poolZat);
    await pool.query(
      `INSERT INTO chain_address_balance (address, balance_zat, received_zat, first_height, last_height)
       VALUES ('t1A', 6, 10, 100, 106), ('t1B', 5, 5, 101, 101)`,
    );
    // Post-quantum: 7 to lock L1 and 2 to L2, then L2's 2 spent.
    await tx("legacy1", 106, 250, 10_000, [{ value: 9 }], [{ lock: "L1", value: 7 }]);
    await tx("legacy2", 107, 300, 10_000, [{ value: 3 }], [{ lock: "L2", value: 2 }, { value: 1 }]);
    await tx("pqspend", 108, 8_000, 15_000, [{ lock: "L2", value: 2 }], [{ value: 2 }]);
    await pool.query(
      "INSERT INTO chain_rich_list_meta (id, unattributed_zat, computed_height) VALUES (true, $1, 110)",
      [3 + 7],
    );
  }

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
      `TRUNCATE quantum_key_status_day, quantum_spend_cost, chain_address_balance,
                chain_rich_list_meta, tx_transparent_io, tx, block CASCADE`,
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("stores the split under its block's UTC day, adding up to the pool", async () => {
    await seed();
    const status = await recordKeyStatus(pool, ts(110) + 60);
    expect(status).toMatchObject({
      height: 110,
      transparentPoolZat: 21,
      keyOnChain: { zat: 6, addresses: 1 },
      neverSpent: { zat: 5, addresses: 1 },
      otherScripts: { zat: 3, addresses: null },
      postQuantum: { zat: 7, addresses: 1 },
    });
    expect(await loadKeyStatusDays(pool)).toEqual([
      { day: "2026-12-17", height: 110, keyOnChainZat: 6, transparentPoolZat: 21 },
    ]);
    // A second read the same day replaces the row rather than adding one.
    await recordKeyStatus(pool, ts(110) + 120);
    expect(await loadKeyStatusDays(pool)).toHaveLength(1);
  });

  it("stores nothing when the parts do not add up to the pool", async () => {
    await seed(22);
    const logs: string[] = [];
    expect(await recordKeyStatus(pool, ts(110), (m) => logs.push(m))).toBeNull();
    expect(await loadKeyStatusDays(pool)).toEqual([]);
    expect(logs.join()).toMatch(/does not add up/);
  });

  it("refuses a post-quantum row that also carries an address, and a block with no pool", async () => {
    await seed();
    await pool.query("UPDATE tx_transparent_io SET address = 't1x' WHERE pq_lock = 'L1'");
    const logs: string[] = [];
    expect(await recordKeyStatus(pool, ts(110), (m) => logs.push(m))).toBeNull();
    expect(logs.join()).toMatch(/counted twice/);
    await pool.query("UPDATE tx_transparent_io SET address = NULL WHERE pq_lock = 'L1'");
    await pool.query("UPDATE block SET transparent_pool_zat = NULL WHERE height = 110");
    expect(await recordKeyStatus(pool, ts(110), (m) => logs.push(m))).toBeNull();
    expect(logs.at(-1)).toMatch(/no transparent pool/);
    expect(await loadKeyStatusDays(pool)).toEqual([]);
  });

  it("leaves the other parts when one read fails", async () => {
    await seed();
    await recordKeyStatus(pool, ts(110));
    const cost = await computeSpendCost(pool, NU8, ts(110));
    // The cost table gone: its read fails, the rest still answer.
    await pool.query("ALTER TABLE quantum_spend_cost RENAME TO quantum_spend_cost_gone");
    try {
      const read = await loadQuantumChainAnalytics(pool, NU8);
      expect(read.spendCost).toBeNull();
      expect(read.keyStatus?.height).toBe(110);
      expect(read.postQuantum?.balanceZat).toBe(7);
      expect(read.failed).toEqual(["spendCost"]);
      // With an earlier good read, the failed part keeps it, and the failure is logged by name.
      const logs: string[] = [];
      const kept = await loadQuantumChainAnalytics(
        pool,
        NU8,
        { ...read, spendCost: { ...cost!, computedAt: 1 } },
        (m) => logs.push(m),
      );
      expect(kept.spendCost?.computedAt).toBe(1);
      expect(kept.failed).toEqual([]);
      expect(kept.kept).toEqual(["spendCost"]);
      expect(logs.join()).toMatch(/the spendCost read failed/);
      // Past the keep window the earlier read is no longer served: the part is a failure.
      const expired = await loadQuantumChainAnalytics(
        pool,
        NU8,
        { ...read, spendCost: { ...cost!, computedAt: 1 } },
        () => undefined,
        () => false,
      );
      expect(expired.spendCost).toBeNull();
      expect(expired.failed).toEqual(["spendCost"]);
      expect(expired.kept).toEqual([]);
    } finally {
      await pool.query("ALTER TABLE quantum_spend_cost_gone RENAME TO quantum_spend_cost");
    }
  });

  it("splits the medians by whether the one input is post-quantum", async () => {
    await seed();
    const cost = await computeSpendCost(pool, NU8, ts(110) + 60);
    expect(cost).toMatchObject({
      fromHeight: NU8,
      toHeight: 110,
      window: "since-nu8",
      postQuantum: { spends: 1, medianBytes: 8_000, medianFeeZat: 15_000 },
      legacy: { spends: 2, medianBytes: 250, medianFeeZat: 10_000 },
      // Six coinbases from 105 and the three spends; three touch post-quantum coins.
      transactions: 9,
      postQuantumTransactions: 3,
      bytes: 600 + 250 + 300 + 8_000,
      postQuantumBytes: 250 + 300 + 8_000,
    });
    await storeSpendCost(pool, cost!);
    const read = await loadQuantumChainAnalytics(pool, NU8);
    expect(read.spendCost).toEqual(cost);
  });

  it("takes the trailing 30 days once NU8 is older than that", async () => {
    await seed();
    // Thirty days after block 103: NU8 at 100 is older than the window, which starts at 103.
    const cost = await computeSpendCost(pool, 100, ts(103) + 30 * 86_400);
    expect(cost).toMatchObject({ window: "trailing-30-days", fromHeight: 103, toHeight: 110 });
  });

  it("steps the post-quantum balance by hour since NU8", async () => {
    await seed();
    const pq = await loadPostQuantumSince(pool, NU8);
    expect(pq).toMatchObject({ height: 110, balanceZat: 7, fundedAddresses: 1, spends: 1 });
    expect(pq?.grain).toBe("hour");
    expect(pq?.points.at(-1)?.balanceZat).toBe(7);
    expect(pq?.points.every((p) => p.at % 3_600 === 0)).toBe(true);
  });

  it("serves the read on the private route", async () => {
    await seed();
    await recordKeyStatus(pool, ts(110));
    const res = await chartSeriesRoutes(undefined, pool).request(QUANTUM_PATH);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { keyStatus: { height: number } };
    expect(body.keyStatus.height).toBe(110);
  });
});
