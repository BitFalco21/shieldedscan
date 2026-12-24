import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { parseBlock } from "@/data/chain/parse";
import type { RpcBlock } from "@/data/chain/rpc-types";
import { PostgresChainStore } from "../postgres-chain-store";
import { IngestCheckError } from "../ingest-checks";
import b4726000 from "@/data/chain/__fixtures__/block-testnet-4726000.json";
import b4727365 from "@/data/chain/__fixtures__/block-testnet-4727365.json";
import b4727368 from "@/data/chain/__fixtures__/block-testnet-4727368.json";
import b4727528 from "@/data/chain/__fixtures__/block-testnet-4727528.json";
import b4727531 from "@/data/chain/__fixtures__/block-testnet-4727531.json";
import b4727561 from "@/data/chain/__fixtures__/block-testnet-4727561.json";
import b4728757 from "@/data/chain/__fixtures__/block-testnet-4728757.json";
import b4731184 from "@/data/chain/__fixtures__/block-testnet-4731184.json";

/**
 * NU8 blocks captured from our testnet node, replayed through the real store into a real Postgres.
 * 4,727,365 → 4,727,368 → 4,727,528 → 4,727,531 → 4,727,561 is a chain of post-quantum spends,
 * each block spending an output the previous one made, so every input resolves and every ingest
 * check runs: the v7 fee against the balance equation, the transparent bundle, the coinbase's fee
 * bundle against the block's fees, and the transparent pool against every stored input and output.
 *
 *   TEST_DATABASE_URL=postgres://explorer:<pw>@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/__tests__/nu8-ingest.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const NAME = "explorer_nu8_ingest_test";
const CHAIN = [b4726000, b4727365, b4727368, b4727528, b4727531, b4727561, b4728757, b4731184].map(
  (b) => b as unknown as RpcBlock,
);
/** The coinbase's ZIP 248 fee bundle: the block's fees as the node counts them. */
const COINBASE_FEES: Record<number, number> = {
  4_726_000: 0,
  4_727_365: 20_000,
  4_727_368: 250_000,
  4_727_528: 10_000,
  4_727_531: 250_000,
  4_727_561: 250_000,
  4_728_757: 21_200,
  4_731_184: 250_000,
};

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

describeDb("NU8 ingest", () => {
  let url: string;
  let pool: Pool;
  let store: PostgresChainStore;
  const logged: string[] = [];

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${NAME}`);
      await admin.query(`CREATE DATABASE ${NAME}`);
    } finally {
      await admin.end();
    }
    url = withDatabase(DATABASE_URL!, NAME);
    pool = new Pool({ connectionString: url, max: 2 });
    store = new PostgresChainStore(pool, {
      checkPolicy: "throw",
      stampReceivedAt: true,
      stampReceivedAtFrom: 4_727_500,
      log: (m) => logged.push(m),
    });
    await store.applySchema("./server/schema-chain.sql");
    for (const raw of CHAIN) await store.ingestBlock(parseBlock(raw, "testnet"));
  });

  afterAll(async () => {
    await store.close();
    await pool.end();
  });

  it("re-applies its schema with the NU8 columns", async () => {
    await expect(store.applySchema("./server/schema-chain.sql")).resolves.toBeUndefined();
  });

  it("stores every block's fees as the coinbase's fee bundle states them, never negative", async () => {
    const { rows } = await pool.query<{ height: number; total_fee_zat: string | null }>(
      "SELECT height, total_fee_zat::text FROM block ORDER BY height",
    );
    expect(rows).toHaveLength(CHAIN.length);
    for (const row of rows) {
      expect(Number(row.total_fee_zat), String(row.height)).toBe(COINBASE_FEES[row.height]);
    }
    const negative = await pool.query("SELECT txid FROM tx WHERE fee_zat < 0");
    expect(negative.rows).toEqual([]);
    expect(logged).toEqual([]);
  });

  it("names the coinbase, its miner and its tag", async () => {
    const { rows } = await pool.query<{
      height: number;
      miner_kind: string;
      miner_address: string | null;
      coinbase_tag: string | null;
      coinbases: number;
    }>(
      `SELECT b.height, b.miner_kind, b.miner_address, b.coinbase_tag,
              (SELECT count(*)::int FROM tx t WHERE t.block_height = b.height AND t.is_coinbase
                 AND t.kind = 'coinbase' AND t.fee_zat IS NULL) AS coinbases
         FROM block b ORDER BY b.height`,
    );
    for (const row of rows) {
      expect(row.coinbases, String(row.height)).toBe(1);
      // v7 coinbase data has no height push: the miner's first byte is kept.
      expect(row.coinbase_tag).toMatch(/^🌸: \S/);
      if (row.height === 4_728_757) expect(row.miner_kind).toBe("shielded");
      else expect(row.miner_address).toMatch(/^tm[1-9A-HJ-NP-Za-km-z]{33}$/);
    }
  });

  it("stores post-quantum legs as transparent value with their lock, and resolves PQ spends", async () => {
    const out = await pool.query(
      `SELECT address, value_zat::text, script_type, pq_lock FROM tx_transparent_io
        WHERE txid LIKE '45c33f99%' AND io = 'out'`,
    );
    expect(out.rows).toEqual([
      {
        address: null,
        value_zat: "26006666",
        script_type: "pq-bonsai",
        pq_lock: "4db96e282c4f53a49ac2018f992670ac5ec82f3ccb01595a9ca25d834f43c0bb",
      },
    ]);
    const spend = await pool.query(
      `SELECT address, value_zat::text, pq_lock, prev_txid FROM tx_transparent_io
        WHERE txid LIKE '6d5c57df%' AND io = 'in'`,
    );
    expect(spend.rows).toEqual([
      {
        address: null,
        value_zat: "26006666",
        pq_lock: "4db96e282c4f53a49ac2018f992670ac5ec82f3ccb01595a9ca25d834f43c0bb",
        prev_txid: "45c33f9994ed22f39cba38fc35b1d46747c4ac98840a2f5c2ae7107be238c377",
      },
    ]);
    const kinds = await pool.query<{ kind: string; direction: string | null; fee: string }>(
      "SELECT kind, direction, fee_zat::text AS fee FROM tx WHERE txid LIKE '45c33f99%'",
    );
    expect(kinds.rows).toEqual([{ kind: "mixed", direction: "unshielding", fee: "20000" }]);
  });

  it("stores the node's NSM delta, the ZIP 233 term and an unmonitored FDLDF as absent", async () => {
    const block = await pool.query(
      "SELECT fdldf_pool_zat, nsm_delta_zat::text FROM block WHERE height = 4731184",
    );
    expect(block.rows).toEqual([{ fdldf_pool_zat: null, nsm_delta_zat: "150000" }]);
    const terms = await pool.query<{ version: number; nsm: string | null }>(
      `SELECT version, nsm_delta_zat::text AS nsm FROM tx WHERE block_height = 4731184
        ORDER BY version`,
    );
    // The v6 transaction has no ZIP 233 term at all; the v7 coinbase removed nothing.
    expect(terms.rows).toEqual([
      { version: 6, nsm: null },
      { version: 7, nsm: "0" },
    ]);
  });

  it("stamps arrival only from the height it is told to, leaving a re-ingested range NULL", async () => {
    const { rows } = await pool.query<{ height: number; stamped: boolean }>(
      "SELECT height, received_at IS NOT NULL AS stamped FROM block ORDER BY height",
    );
    for (const row of rows) expect(row.stamped, String(row.height)).toBe(row.height >= 4_727_500);
  });

  it("refuses, under the testnet policy, a block whose transparent pool does not reconcile", async () => {
    const doctored = structuredClone(b4727561) as unknown as RpcBlock;
    const pool0 = doctored.valuePools.find((p) => p.id === "transparent")!;
    pool0.valueDeltaZat = (pool0.valueDeltaZat ?? 0) + 1;
    doctored.height = 4_727_562;
    doctored.hash = "doctored".padEnd(64, "0");
    doctored.tx = doctored.tx.map((t) => ({
      ...t,
      txid: `d${t.txid.slice(1)}`,
      ...(t.coinbase ? { coinbase: { ...t.coinbase, blockHeight: 4_727_562 } } : {}),
    }));
    await expect(store.ingestBlock(parseBlock(doctored, "testnet"))).rejects.toThrow(
      IngestCheckError,
    );
    const kept = await pool.query("SELECT 1 FROM block WHERE height = 4727562");
    expect(kept.rows).toEqual([]);

    // The mainnet policy keeps the block and logs the failure instead.
    const lenient = new PostgresChainStore(pool, { log: (m) => logged.push(m) });
    await lenient.ingestBlock(parseBlock(doctored, "testnet"));
    expect(logged.at(-1)).toMatch(/^ingest check FAILED at block 4727562: transparent-pool/);
    await lenient.rollbackAbove(4_731_184);
  });

  it("reads a post-quantum side back with its lock, at the lock's canonical tutest address", async () => {
    vi.resetModules();
    vi.stubEnv("ZCASH_NETWORK", "testnet");
    try {
      const { ChainIndexStore } = await import("../chain-index-store");
      const tx = await new ChainIndexStore(pool).getTransaction(
        "45c33f9994ed22f39cba38fc35b1d46747c4ac98840a2f5c2ae7107be238c377",
      );
      expect(tx?.transparentOutputs).toEqual([
        {
          address:
            "tutest1y8elsy3qflrpp3c4vtutjj06tvstlfhug82fuwnmy2df7tpd4xyhhmzzxt4mlptfdylt9hd3da9sn8umscafqjsk",
          valueZat: 26_006_666,
          pqLock: "4db96e282c4f53a49ac2018f992670ac5ec82f3ccb01595a9ca25d834f43c0bb",
        },
      ]);
      // The address is the lock, encoded: decoding it gives the lock back.
      const { pqLockOf } = await import("../pq-address");
      expect(pqLockOf(tx!.transparentOutputs[0]!.address)).toBe(tx!.transparentOutputs[0]!.pqLock);
      expect(tx?.feeZat).toBe(20_000);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });
});
