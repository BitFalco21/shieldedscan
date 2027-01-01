import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresChainStore } from "../postgres-chain-store";
import { UNSPENT_MAX_ENTRIES, unspentCountSql, unspentIndex } from "../v1/unspent";

/**
 * The count that bounds a read of an address's coins, against a real database: it covers payments in
 * and out, stops at the limit, files a post-quantum address by its lock, and seeks an index.
 *
 *   TEST_DATABASE_URL=postgres://test:test@127.0.0.1:55433/test \
 *     npx vitest run server/__tests__/v1-unspent-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_v1_unspent_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const ADDRESS = "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy";
const OTHER = "t1Zf3LguvARoFTuwHGgViDi2UwWJPQLyd7s";
const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
const txid = (n: number) => String(n).padStart(64, "0");
const transparent = { address: ADDRESS, pqLock: null };

describeDb("the count behind an address's unspent outputs", () => {
  let pool: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.end();
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, TEST_DB) });
    await new PostgresChainStore(pool, { trackSyncState: false }).applySchema(
      "./server/schema-chain.sql",
    );
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("has no tip before the first block", async () => {
    expect(await unspentIndex(pool)(transparent, 10)).toEqual({ tip: null, entries: 0 });
  });

  it("counts both directions of one address, up to the limit, and states the newest block", async () => {
    for (const h of [1, 2, 3]) {
      await pool.query(
        `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
         VALUES ($1, $2, $3, $4, 100, 1)`,
        [h, `b${h}`.padEnd(64, "0"), `b${h - 1}`.padEnd(64, "0"), 1_000 + h],
      );
      await pool.query(
        `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, version, size_bytes, kind, fee_zat)
         VALUES ($1, $2, $3, false, 7, 100, 'transparent', 10)`,
        [txid(h), h, 1_000 + h],
      );
    }
    const rows: [string, "in" | "out", number, string | null, string | null][] = [
      [txid(1), "out", 0, ADDRESS, null],
      [txid(1), "out", 1, ADDRESS, null],
      [txid(1), "out", 2, OTHER, null],
      [txid(2), "in", 0, ADDRESS, null],
      [txid(2), "out", 0, null, LOCK],
      [txid(3), "out", 0, null, null],
    ];
    for (const [id, io, ordinal, address, lock] of rows) {
      await pool.query(
        `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat, block_height, pq_lock)
         VALUES ($1, $2, $3, $4, 5, 1, $5)`,
        [id, io, ordinal, address, lock],
      );
    }
    const count = unspentIndex(pool);
    expect(await count(transparent, 10)).toEqual({ tip: 3, entries: 3 });
    expect(await count(transparent, 2)).toEqual({ tip: 3, entries: 2 });
    expect(await count({ address: "tu1…", pqLock: LOCK }, 10)).toEqual({
      tip: 3,
      entries: 1,
    });
  });

  it("can seek an index either way", async () => {
    const client = await pool.connect();
    try {
      await client.query("SET enable_seqscan = off");
      for (const [column, index] of [
        ["address", "io_address_idx"],
        ["pq_lock", "tx_transparent_io_pq_lock_idx"],
      ] as const) {
        const { rows } = await client.query(`EXPLAIN ${unspentCountSql(column)}`, [
          "x",
          UNSPENT_MAX_ENTRIES + 1,
        ]);
        expect(JSON.stringify(rows)).toContain(index);
      }
    } finally {
      client.release(true);
    }
  });
});
