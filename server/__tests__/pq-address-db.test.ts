import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postQuantumAddress } from "@/domain";
import { ChainIndexStore } from "../chain-index-store";
import { PostgresChainStore } from "../postgres-chain-store";
import { loadPostQuantumSummary, loadPqAddress } from "../pq-address";

/**
 * A post-quantum address's reads against a real database: its totals and history are found by the
 * lock every row carries, its entries come back written at the lock's canonical `tu` address, and
 * the reads seek `tx_transparent_io_pq_lock_idx` rather than scan the ledger.
 *
 *   TEST_DATABASE_URL=postgres://test:test@127.0.0.1:55433/test \
 *     npx vitest run server/__tests__/pq-address-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_pq_address_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

// The real mainnet address and its lock (block 3,687,457 onwards).
const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
const ADDRESS =
  "tu1p8asl6jmwygq5uxklyuwunnv83fxrntnvxy2w32c6m665nepqp5rs8ttezzv4f2emkkthn3jylg98n2lfvkl37rk";
const OTHER_LOCK = "ab".repeat(32);
const txid = (n: number) => String(n).padStart(64, "0");

describeDb("post-quantum address reads", () => {
  let pool: Pool;
  let index: ChainIndexStore;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.end();
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, TEST_DB) });
    await new PostgresChainStore(pool, { trackSyncState: false }).applySchema(
      "./server/schema-chain.sql",
    );
    for (const h of [1, 2, 3, 4]) {
      await pool.query(
        `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
         VALUES ($1, $2, $3, $4, 100, 1)`,
        [h, `b${h}`.padEnd(64, "0"), `b${h - 1}`.padEnd(64, "0"), 1_000 + h],
      );
      await pool.query(
        `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, version, size_bytes, kind, fee_zat)
         VALUES ($1, $2, $3, false, 7, 100, 'mixed', 10)`,
        [txid(h), h, 1_000 + h],
      );
    }
    // Paid 500 at 1 and 300 at 2; the 500 spent at 3 with 120 back as change. Block 4 touches
    // another lock only, which must not leak in.
    const io: [string, "in" | "out", number, number, number, string][] = [
      [txid(1), "out", 0, 500, 1, LOCK],
      [txid(2), "out", 0, 300, 2, LOCK],
      [txid(3), "in", 0, 500, 3, LOCK],
      [txid(3), "out", 0, 120, 3, LOCK],
      [txid(4), "out", 0, 999, 4, OTHER_LOCK],
    ];
    for (const [id, side, ordinal, value, height, lock] of io) {
      await pool.query(
        `INSERT INTO tx_transparent_io
           (txid, io, ordinal, address, value_zat, script_type, block_height, pq_lock)
         VALUES ($1, $2, $3, NULL, $4, 'pq-bonsai', $5, $6)`,
        [id, side, ordinal, value, height, lock],
      );
    }
    index = new ChainIndexStore(pool);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("totals a lock's rows: balance, transactions, spends, first and last", async () => {
    expect(await loadPqAddress(index, ADDRESS)).toEqual({
      kind: "post-quantum",
      address: ADDRESS,
      lock: LOCK,
      balanceZat: 420,
      totalReceivedZat: 920,
      totalSentZat: 500,
      txCount: 3,
      spendCount: 1,
      firstSeen: { height: 1, timestamp: 1_001 },
      lastSeen: { height: 3, timestamp: 1_003 },
    });
  });

  it("totals every lock at the index's tip: unspent coins, funded and ever-paid addresses", async () => {
    // LOCK holds 420 in two unspent outputs (300 and the 120 change); OTHER_LOCK holds 999 in one.
    expect(await loadPostQuantumSummary(index)).toEqual({
      height: 4,
      unspentZat: 1_419,
      unspentOutputs: 3,
      fundedAddresses: 2,
      addressesEverPaid: 2,
      spends: 1,
    });
  });

  it("answers a lock with no rows as never paid, and refuses a walk past its cap", async () => {
    const unpaid = postQuantumAddress("cd".repeat(32), "mainnet")!;
    expect(await loadPqAddress(index, unpaid)).toMatchObject({
      balanceZat: 0,
      txCount: 0,
      spendCount: 0,
      firstSeen: null,
      lastSeen: null,
    });
    expect(await index.pqLockSummary(LOCK, 3)).toBeNull();
    expect(await loadPqAddress(index, "t1NotAPostQuantumAddress0000000000")).toBeUndefined();
  });

  it("finds a transaction that spent a lock, and none for a lock never spent from", async () => {
    expect(await index.pqLockSpendTxid(LOCK)).toBe(txid(3));
    expect(await index.pqLockSpendTxid(OTHER_LOCK)).toBeNull();
  });

  it("pages the history newest first, entries written at the lock's canonical address", async () => {
    const first = await index.listTransactionsByPqLock(LOCK, { limit: 2 });
    expect(first.items.map((t) => t.txid)).toEqual([txid(3), txid(2)]);
    const spend = first.items[0]!;
    expect(spend.transparentInputs).toEqual([{ address: ADDRESS, valueZat: 500, pqLock: LOCK }]);
    expect(spend.transparentOutputs).toEqual([{ address: ADDRESS, valueZat: 120, pqLock: LOCK }]);
    const second = await index.listTransactionsByPqLock(LOCK, {
      limit: 2,
      before: first.nextCursor!,
    });
    expect(second.items.map((t) => t.txid)).toEqual([txid(1)]);
    expect(second.nextCursor).toBeNull();
  });

  it("seeks the partial lock index", async () => {
    const client = await pool.connect();
    try {
      await client.query("SET enable_seqscan = off");
      const { rows } = await client.query<{ "QUERY PLAN": string }>(
        `EXPLAIN SELECT io, value_zat FROM tx_transparent_io
          WHERE pq_lock = $1 AND block_height IS NOT NULL AND block_height <= $2 LIMIT $3`,
        [LOCK, 4, 10],
      );
      expect(rows.map((r) => r["QUERY PLAN"]).join("\n")).toContain(
        "tx_transparent_io_pq_lock_idx",
      );
    } finally {
      await client.query("RESET enable_seqscan");
      client.release();
    }
  });
});
