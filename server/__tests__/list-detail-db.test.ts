import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addressCounterparties,
  addressDeltaZat,
  publicValueZat,
  txDirection,
  txKind,
  usesPostQuantum,
} from "@/domain";
import { txFlowPath } from "@/domain/tx-flow-path";
import { ChainIndexStore } from "../chain-index-store";
import "../pg-types";

/**
 * List rows are read with each side summed in SQL. Everything a list states must equal what the
 * whole transaction states, on a real database: SUM, the grouping of unnamed scripts and the order
 * of first appearance are SQL's, not the test's.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_list_detail_test";
const withDatabase = (url: string, name: string) => {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
};

const LOCK = "0a".repeat(32);
const SELF = "t1self";
type Io = [io: "in" | "out", address: string | null, value: number, lock?: string];
const TXS: { id: string; coinbase?: boolean; ironwood?: number; io: Io[] }[] = [
  {
    id: "1",
    coinbase: true,
    io: [
      ["out", SELF, 50],
      ["out", "t3fund", 7],
    ],
  },
  {
    id: "2",
    io: [
      ...Array.from({ length: 300 }, (): Io => ["in", SELF, 10]),
      ["out", "t1b", 5],
      ["out", null, 0],
      ["out", null, 3],
      ["out", "t1b", 6],
      ["out", SELF, 900],
    ],
  },
  { id: "3", ironwood: 40, io: [["in", SELF, 45]] },
  { id: "4", ironwood: -40, io: [["out", SELF, 39]] },
  {
    id: "5",
    io: [
      ["in", SELF, 9],
      ["out", null, 4, LOCK],
      ["out", null, 4, LOCK],
    ],
  },
  {
    id: "6",
    io: [
      ["in", SELF, 0],
      ["out", SELF, 0],
    ],
  },
];
const txid = (id: string) => id.repeat(64);

describeDb("list rows", () => {
  let pool: Pool;
  let store: ChainIndexStore;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEST_DB}`);
    await admin.end();
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, TEST_DB), max: 4 });
    await pool.query(readFileSync("server/schema-chain.sql", "utf8"));
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
       VALUES (1, $1, $2, 1790000000, 1, $3)`,
      ["b".repeat(64), "a".repeat(64), TXS.length],
    );
    for (const tx of TXS) {
      await pool.query(
        `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, version, size_bytes,
                         ironwood_actions, ironwood_value_balance_zat)
         VALUES ($1, 1, 1790000000, $2, $3, 6, 1, $4, $5)`,
        [
          txid(tx.id),
          tx.coinbase ?? false,
          tx.coinbase ? "coinbase" : tx.ironwood ? "mixed" : "transparent",
          tx.ironwood ? 2 : null,
          tx.ironwood ?? null,
        ],
      );
      const next = { in: 0, out: 0 };
      for (const [io, address, value, lock] of tx.io) {
        await pool.query(
          `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat, block_height, pq_lock)
           VALUES ($1, $2, $3, $4, $5, 1, $6)`,
          [txid(tx.id), io, next[io]++, address, value, lock ?? null],
        );
      }
    }
    store = new ChainIndexStore(pool);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("states what the whole transaction states, in a block's and in the chain's list", async () => {
    const lists = [
      await store.listBlockTransactions(1, { limit: 50 }),
      await store.listChainTransactions("all", { limit: 50 }),
      await store.listTransactions(SELF, { limit: 50 }, "totals"),
    ];
    for (const { items } of lists) {
      expect(items).toHaveLength(TXS.length);
      for (const row of items) {
        const whole = (await store.getTransaction(row.txid))!;
        const facts = (tx: typeof whole) => [
          txKind(tx),
          txDirection(tx),
          publicValueZat(tx),
          txFlowPath(tx),
          usesPostQuantum(tx),
        ];
        expect(facts(row), row.txid).toEqual(facts(whole));
        expect(row.transparentInputs.length).toBeLessThanOrEqual(2);
        expect(row.transparentOutputs.length).toBeLessThanOrEqual(2);
      }
    }
  });

  it("names the same other parties and the same net change in an address's history", async () => {
    const { items } = await store.listTransactions(SELF, { limit: 50 });
    expect(items).toHaveLength(TXS.length);
    for (const row of items) {
      const whole = (await store.getTransaction(row.txid))!;
      expect(addressDeltaZat(row, SELF)).toBe(addressDeltaZat(whole, SELF));
      expect(addressCounterparties(row, SELF)).toEqual(addressCounterparties(whole, SELF));
    }
    const wide = items.find((tx) => tx.txid === txid("2"))!;
    expect(wide.transparentInputs).toHaveLength(1);
  });
});
