import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postQuantumAddress } from "@/domain";
import { addressActivityWindow } from "../address-activity";
import { lifetimeTxCount } from "../address-counts";
import { addressValueExtremes } from "../address-extremes";
import {
  loadLabelledBalances,
  loadRichListPage,
  loadRichListSummary,
  richListStanding,
} from "../network-routes";
import { PostgresChainStore } from "../postgres-chain-store";
import { readAddressBatch } from "../v1/export/address-walk";

/**
 * Post-quantum holders on the rich list, and the per-address reads by lock, on a real database.
 *
 * Every way of reaching a row (forward and backward cursors at every page size, every rank) is held
 * to one list sorted here, over balances that tie within each kind and across the two.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_rich_pq_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const HEIGHT = 5;
const UNATTRIBUTED_OTHER = 77;
const LEGACY: [string, number][] = [
  ["t1aaa", 900],
  ["t1bbb", 500],
  ["t1ccc", 500],
  ["t1ddd", 300],
  ["t1eee", 300],
  ["t1fff", 100],
  ["t1ggg", 5],
];
/** Lock byte and balance: ahead of all, tied with legacy rows, tied with each other, and last. */
const LOCKS: [string, number][] = [
  ["01", 1_000],
  ["02", 500],
  ["03", 500],
  ["04", 200],
  ["05", 100],
  ["06", 1],
];
const SPENT_LOCK = "07".repeat(32);
const lockOf = (byte: string) => byte.repeat(32);
const addressOf = (lock: string) => postQuantumAddress(lock, "mainnet")!;
const txid = (n: number) => String(n).padStart(64, "0");

const EXPECTED = [
  ...LEGACY.map(([address, balanceZat]) => ({ address, balanceZat })),
  ...LOCKS.map(([byte, balanceZat]) => ({ address: addressOf(lockOf(byte)), balanceZat })),
]
  .sort((a, b) => b.balanceZat - a.balanceZat || (a.address < b.address ? -1 : 1))
  .map((r, i) => ({ rank: i + 1, ...r }));
const PQ_TOTAL = LOCKS.reduce((sum, [, zat]) => sum + zat, 0);

describeDb("the rich list with post-quantum holders", () => {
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
    await pool.query(
      `CREATE TABLE IF NOT EXISTS address_tx_count (address TEXT PRIMARY KEY, n BIGINT NOT NULL)`,
    );
    for (let h = 1; h <= HEIGHT + 1; h++) {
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
    for (const [address, zat] of LEGACY) {
      await pool.query(
        `INSERT INTO chain_address_balance
           (address, balance_zat, received_zat, first_height, last_height, tx_count)
         VALUES ($1, $2, $2, 1, 1, 1)`,
        [address, zat],
      );
    }
    let ordinal = 0;
    const io = (height: number, side: "in" | "out", lock: string, zat: number) =>
      pool.query(
        `INSERT INTO tx_transparent_io
           (txid, io, ordinal, address, value_zat, script_type, block_height, pq_lock)
         VALUES ($1, $2, $3, NULL, $4, 'pq-bonsai', $5, $6)`,
        [txid(height), side, ordinal++, zat, height, lock],
      );
    // Lock 01 is paid twice and spends some; the emptied lock holds nothing; the row above HEIGHT
    // is past the balances' block and must not be counted.
    await io(1, "out", lockOf("01"), 700);
    await io(2, "out", lockOf("01"), 400);
    await io(3, "in", lockOf("01"), 400);
    await io(3, "out", lockOf("01"), 300);
    for (const [byte, zat] of LOCKS.slice(1)) await io(2, "out", lockOf(byte), zat);
    await io(1, "out", SPENT_LOCK, 50);
    await io(4, "in", SPENT_LOCK, 50);
    await io(HEIGHT + 1, "out", lockOf("06"), 9_999);
    await pool.query(
      `INSERT INTO chain_rich_list_meta (id, unattributed_zat, computed_height)
       VALUES (true, $1, $2)
       ON CONFLICT (id) DO UPDATE SET unattributed_zat = $1, computed_height = $2`,
      [PQ_TOTAL + UNATTRIBUTED_OTHER, HEIGHT],
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  const brief = (items: { rank: number; address: string; balanceZat: number }[]) =>
    items.map(({ rank, address, balanceZat }) => ({ rank, address, balanceZat }));

  it("pages forward through every holder once, at every page size", async () => {
    for (let limit = 1; limit <= EXPECTED.length + 1; limit++) {
      const seen = [];
      let before: string | undefined;
      do {
        const page = await loadRichListPage(pool, { limit, ...(before ? { before } : {}) });
        seen.push(...page.items);
        before = page.nextCursor ?? undefined;
      } while (before);
      expect(brief(seen), `limit ${limit}`).toEqual(EXPECTED);
    }
  });

  it("pages backward from the end through every holder once, at every page size", async () => {
    const { ORIGIN_CURSOR } = await import("@/data/cursor");
    for (let limit = 1; limit <= EXPECTED.length + 1; limit++) {
      const seen: typeof EXPECTED = [];
      let after: string | null = ORIGIN_CURSOR;
      while (after) {
        const page: Awaited<ReturnType<typeof loadRichListPage>> = await loadRichListPage(pool, {
          limit,
          after,
        });
        if (page.items.length === 0) break;
        seen.unshift(...brief(page.items));
        after = page.prevCursor;
      }
      expect(seen, `limit ${limit}`).toEqual(EXPECTED);
    }
  });

  it("starts a page at any rank, and past the last holder answers nothing", async () => {
    for (let fromRank = 1; fromRank <= EXPECTED.length + 3; fromRank++) {
      for (const limit of [1, 3, 50]) {
        const page = await loadRichListPage(pool, { limit, fromRank });
        expect(brief(page.items), `rank ${fromRank}, limit ${limit}`).toEqual(
          EXPECTED.slice(fromRank - 1, fromRank - 1 + limit),
        );
      }
    }
  });

  it("gives an address the rank the list gives it, whichever kind it is", async () => {
    for (const { address, rank } of EXPECTED) {
      const standing = await richListStanding(pool, address);
      expect(standing, address).toMatchObject({ onList: true, rank, computedHeight: HEIGHT });
    }
    for (const address of ["t1nobody", addressOf(SPENT_LOCK)]) {
      expect(await richListStanding(pool, address)).toMatchObject({ onList: false, rank: null });
    }
    const asked = ["t1ggg", "t1bbb", "t1nobody"];
    const { items } = await loadLabelledBalances(pool, asked);
    expect(items.map((i) => i.rank)).toEqual(
      asked.map((a) => EXPECTED.find((e) => e.address === a)?.rank ?? null),
    );
  });

  it("counts every holder and zatoshi once, and leaves only nameless value unattributed", async () => {
    const summary = await loadRichListSummary(pool);
    const total = EXPECTED.reduce((sum, e) => sum + e.balanceZat, 0);
    expect(summary).toMatchObject({
      height: HEIGHT,
      addressCount: EXPECTED.length,
      totalZat: total,
      unattributedZat: UNATTRIBUTED_OTHER,
    });
    expect(summary.bands.reduce((n, b) => n + b.totalZat, 0)).toBe(total);
    expect(summary.topShares[0]).toEqual({
      count: 10,
      totalZat: EXPECTED.slice(0, 10).reduce((sum, e) => sum + e.balanceZat, 0),
    });
  });

  it("reads one address's window, extremes, count and export by its lock", async () => {
    const address = addressOf(lockOf("01"));
    expect(await lifetimeTxCount(pool, address)).toBe(3);
    expect(await lifetimeTxCount(pool, addressOf("ee".repeat(32)))).toBe(0);
    expect(await addressActivityWindow(pool, address, 1_002, 1_004)).toMatchObject({
      txCount: 2,
      receivedZat: 700,
      sentZat: 400,
      netZat: 300,
      lifetimeTxCount: 3,
      complete: true,
    });
    const extremes = await addressValueExtremes(pool, address);
    expect(extremes.largestReceived).toMatchObject({ netChangeZat: 700, txid: txid(1) });
    expect(extremes.largestSent).toMatchObject({ netChangeZat: -100, txid: txid(3) });
    const { rows } = await readAddressBatch(pool, address, 0, HEIGHT);
    expect(rows.map((r) => [r.txid, r.receivedZat, r.sentZat])).toEqual([
      [txid(1), 700, 0],
      [txid(2), 400, 0],
      [txid(3), 300, 400],
    ]);
  });
});
