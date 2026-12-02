import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import type { CrossChainTransfer } from "@/domain";
import { PostgresStorePort } from "../postgres-crosschain-store";
import { judgeChainAmount, reconcileChainAmounts } from "../crosschain-chain-amounts";

/**
 * NEAR Intents payouts into Zcash set from the chain, against a real Postgres: each payout shape,
 * each refusal, the write guard, the poller keeping a checked amount, and a dry run writing
 * nothing, with or without the column a deployed image adds.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const T0 = 1_790_000_000;
const USER_T = "t1gqrSWcuapsQCXKXuHnBGDtetTkTkoDdQp";
const USER_U =
  "u14wet489k7q4lapr7ye0rqyx7m0un96hyzfkdg3wl9gf5lwduxuu3ylnz6zxs0jx5cc63xwd5ym9ysj80m2lsgmz664hplq3adap4dx89c887ux6lnkfemawkdc3dc39n0990ehcm3dstw3zlcdf42zfln7rs0hwwdesn6tp8ecnccjxq";
const tx = (n: number) => n.toString(16).padStart(64, "0");

function crossing(id: string, over: Partial<CrossChainTransfer> = {}): CrossChainTransfer {
  return {
    id,
    direction: "in",
    protocol: "near-intents",
    counterpartChain: "BTC",
    counterpartAsset: "BTC",
    counterpartAmount: 0.01,
    counterpartIsSynthetic: false,
    counterpartTxHash: null,
    counterpartAddress: null,
    zcashTxid: null,
    zcashAddress: USER_T,
    zecAmountZat: 100_000_000,
    usdValueAtSwap: 500,
    counterpartUsdAtSwap: 505,
    venueDepositAddress: null,
    status: "completed",
    timestamp: T0,
    ...over,
  };
}

describe("judgeChainAmount", () => {
  it("takes a revision within the measured bounds and refuses the rest", () => {
    expect(judgeChainAmount(100, 100, false)).toBe("same");
    expect(judgeChainAmount(100_000_000, 104_900_000, false)).toBe("corrected");
    expect(judgeChainAmount(100_000_000, 105_100_000, false)).toBe("too-far");
    // A payout below the quote is the side a split payout falls on: a tighter bound.
    expect(judgeChainAmount(100_000_000, 98_100_000, false)).toBe("corrected");
    expect(judgeChainAmount(100_000_000, 97_900_000, false)).toBe("too-far");
    // A fixed per-payout gap passes on a tiny crossing.
    expect(judgeChainAmount(100_000, 107_000, false)).toBe("corrected");
    expect(judgeChainAmount(100_000, 130_000, false)).toBe("too-far");
    expect(judgeChainAmount(100, null, false)).toBe("no-leg");
    expect(judgeChainAmount(100, 0, false)).toBe("no-leg");
    expect(judgeChainAmount(100, 100, true)).toBe("shared-txid");
  });
});

describeDb("NEAR Intents payouts from the chain", () => {
  let pool: Pool;
  let store: PostgresStorePort;

  beforeAll(async () => {
    const name = "explorer_chain_amounts_test";
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.query(`CREATE DATABASE ${name}`);
    } finally {
      await admin.end();
    }
    const url = withDatabase(DATABASE_URL!, name);
    store = new PostgresStorePort(url);
    await store.migrate("server/schema.sql");
    pool = new Pool({ connectionString: url, max: 2 });
    // The chain index's columns the check reads, as `schema-chain.sql` names them.
    await pool.query(`
      CREATE TABLE tx (txid TEXT PRIMARY KEY, fee_zat BIGINT);
      CREATE TABLE tx_transparent_io (
        txid TEXT NOT NULL, io TEXT NOT NULL, ordinal INTEGER NOT NULL, address TEXT,
        value_zat BIGINT, PRIMARY KEY (txid, io, ordinal));`);
  });

  afterAll(async () => {
    await store?.close();
    await pool?.end();
  });

  const io = (
    txid: string,
    kind: "in" | "out",
    ordinal: number,
    address: string,
    zat: number | null,
  ) =>
    pool.query(
      `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat)
       VALUES ($1, $2, $3, $4, $5)`,
      [txid, kind, ordinal, address, zat],
    );
  const amount = async (id: string) =>
    (
      await pool.query(
        `SELECT zec_amount_zat::bigint AS zat, usd_value_at_swap AS usd, zec_amount_basis AS basis
           FROM crosschain_transfer WHERE id = $1`,
        [id],
      )
    ).rows[0];

  beforeEach(async () => {
    await pool.query("TRUNCATE crosschain_transfer, tx, tx_transparent_io");
    for (const t of [1, 2, 4, 5, 6, 7, 9, 10, 11]) {
      await pool.query(`INSERT INTO tx VALUES ($1, $2)`, [tx(t), t === 11 ? null : 10_000]);
    }
    // 1: a transparent payout 7,000 zat above the venue's figure.
    await io(tx(1), "in", 0, "t1vault", 300_000_000);
    await io(tx(1), "out", 0, USER_T, 100_007_000);
    await io(tx(1), "out", 1, "t1vault", 199_983_000);
    // 2: a payout to a unified address: 99,500,000 entered the pools.
    await io(tx(2), "in", 0, "t1vault", 200_000_000);
    await io(tx(2), "out", 0, "t1vault", 100_490_000);
    // 4: a payout the venue's figure matches already.
    await io(tx(4), "out", 0, USER_T, 100_000_000);
    // 5: a payout far from the venue's: a wrong pointer, not a revision.
    await io(tx(5), "out", 0, USER_T, 150_000_000);
    // 6: one transaction two crossings name.
    await io(tx(6), "out", 0, USER_T, 100_000_000);
    // 7: an unresolved input leaves a shielded sum unknown.
    await io(tx(7), "in", 0, "t1vault", null);
    // 9: an older crossing's payout.
    await io(tx(9), "out", 0, USER_T, 100_007_000);
    // 10: a unified address paid on its transparent receiver: nothing entered the pools.
    await io(tx(10), "in", 0, "t1vault", 200_000_000);
    await io(tx(10), "out", 0, "t1receiver", 100_000_000);
    await io(tx(10), "out", 1, "t1vault", 99_990_000);
    // 11: a transaction whose fee is unknown.
    await io(tx(11), "in", 0, "t1vault", 200_000_000);

    await store.upsert([
      crossing("near-intents-t", { zcashTxid: tx(1) }),
      crossing("near-intents-u", { zcashTxid: tx(2), zcashAddress: USER_U }),
      crossing("near-intents-same", { zcashTxid: tx(4) }),
      crossing("near-intents-far", { zcashTxid: tx(5) }),
      crossing("near-intents-batch-a", { zcashTxid: tx(6) }),
      crossing("near-intents-batch-b", { zcashTxid: tx(6) }),
      crossing("near-intents-unresolved", { zcashTxid: tx(7), zcashAddress: USER_U }),
      crossing("near-intents-receiver", { zcashTxid: tx(10), zcashAddress: USER_U }),
      crossing("near-intents-nofee", { zcashTxid: tx(11), zcashAddress: USER_U }),
      crossing("near-intents-notx", { zcashTxid: null }),
      crossing("near-intents-nousd", { zcashTxid: tx(9), usdValueAtSwap: null, timestamp: T0 - 5 }),
      // Out of Zcash the venue's figure stands: never read here.
      crossing("near-intents-out", { direction: "out", zcashTxid: tx(12) }),
      // Another venue: never touched.
      crossing("thorchain-x", { protocol: "thorchain", zcashTxid: tx(1) }),
    ]);
  });

  it("writes nothing on a dry run, and says what it would do", async () => {
    const r = await reconcileChainAmounts(pool, { commit: false, since: null });
    expect(r.verdicts).toEqual({
      same: 1,
      corrected: 3,
      "no-leg": 3,
      "shared-txid": 2,
      "too-far": 1,
    });
    expect(r.deltaZat).toBe(7_000 - 500_000 + 7_000);
    expect(r.written).toBe(0);
    expect(r.farSamples).toEqual([
      { id: "near-intents-far", stored: 100_000_000, chain: 150_000_000 },
    ]);
    expect(r.gaps.transparent).toEqual({ "0": 1, "±20000zat": 2, "+>=5%": 1 });
    expect(r.gaps.shielded).toEqual({ "-<1%": 1 });
    expect(await amount("near-intents-t")).toMatchObject({ zat: 100_000_000, basis: "venue" });
  });

  it("sets each payout the chain can state, at the venue's price, and refuses the rest", async () => {
    const r = await reconcileChainAmounts(pool, { commit: true, since: null, batchSize: 3 });
    expect(r.written).toBe(4);
    const t = await amount("near-intents-t");
    expect(t).toMatchObject({ zat: 100_007_000, basis: "chain" });
    expect(t.usd).toBeCloseTo(500.035);
    expect(await amount("near-intents-u")).toMatchObject({ zat: 99_500_000, basis: "chain" });
    expect(await amount("near-intents-same")).toMatchObject({
      zat: 100_000_000,
      usd: 500,
      basis: "chain",
    });
    expect(await amount("near-intents-nousd")).toMatchObject({
      zat: 100_007_000,
      usd: null,
      basis: "chain",
    });
    for (const id of [
      "near-intents-far",
      "near-intents-batch-a",
      "near-intents-unresolved",
      "near-intents-receiver",
      "near-intents-nofee",
      "near-intents-notx",
      "near-intents-out",
      "thorchain-x",
    ]) {
      expect(await amount(id), id).toMatchObject({ zat: 100_000_000, basis: "venue" });
    }
    // A second pass finds only what it refused.
    const again = await reconcileChainAmounts(pool, { commit: true, since: null });
    expect(again.written).toBe(0);
    expect(again.verdicts.corrected + again.verdicts.same).toBe(0);
  });

  it("looks only as far back as asked", async () => {
    const r = await reconcileChainAmounts(pool, { commit: true, since: T0 });
    expect(r.seen).toBe(9);
    expect(await amount("near-intents-nousd")).toMatchObject({ basis: "venue" });
  });

  it("stops cleanly when the pacer says so", async () => {
    const r = await reconcileChainAmounts(pool, {
      commit: true,
      since: null,
      batchSize: 2,
      afterBatch: async () => "abort",
    });
    expect(r).toMatchObject({ stop: "aborted", seen: 2 });
  });

  it("leaves a row the poller moved between the read and the write", async () => {
    const r = await reconcileChainAmounts(pool, {
      commit: true,
      since: null,
      beforeWrite: async () => {
        await store.upsert([
          crossing("near-intents-t", { zcashTxid: tx(1), zecAmountZat: 100_001_000 }),
        ]);
      },
    });
    expect(r.written).toBe(3);
    expect(await amount("near-intents-t")).toMatchObject({ zat: 100_001_000, basis: "venue" });
  });

  it("keeps a checked amount while the poller re-reads the same payout, and drops it when the payout changes", async () => {
    await reconcileChainAmounts(pool, { commit: true, since: null });
    await store.upsert([crossing("near-intents-t", { zcashTxid: tx(1), usdValueAtSwap: 600 })]);
    const kept = await amount("near-intents-t");
    expect(kept).toMatchObject({ zat: 100_007_000, basis: "chain" });
    // The venue's revised price, applied to the checked amount.
    expect(kept.usd).toBeCloseTo(600.042);
    // A row still on the venue's figure takes the venue's revision as before.
    await store.upsert([
      crossing("near-intents-far", { zcashTxid: tx(5), zecAmountZat: 120_000_000 }),
    ]);
    expect(await amount("near-intents-far")).toMatchObject({ zat: 120_000_000, basis: "venue" });
    // A different transaction: the check no longer describes the row.
    await store.upsert([crossing("near-intents-t", { zcashTxid: tx(4) })]);
    expect(await amount("near-intents-t")).toMatchObject({ zat: 100_000_000, basis: "venue" });
  });

  it("dry-runs on a database without the column, and refuses to commit there", async () => {
    await pool.query(`ALTER TABLE crosschain_transfer DROP COLUMN zec_amount_basis`);
    try {
      const r = await reconcileChainAmounts(pool, { commit: false, since: null });
      expect(r.verdicts.corrected).toBe(3);
      await expect(reconcileChainAmounts(pool, { commit: true, since: null })).rejects.toThrow(
        /zec_amount_basis is missing/,
      );
    } finally {
      await store.migrate("server/schema.sql");
    }
  });
});
