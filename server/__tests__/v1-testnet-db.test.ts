import { readFileSync, readdirSync } from "node:fs";
import type { Hono } from "hono";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { parseBlock } from "@/data/chain/parse";
import type { RpcBlock } from "@/data/chain/rpc-types";
import { ChainIndexStore } from "../chain-index-store";
import { MemoryStorePort } from "../crosschain-store";
import { IndexChainSource } from "../index-chain-source";
import { createPool } from "../pg-pool";
import { PostgresChainStore } from "../postgres-chain-store";
import { freshDatabase } from "./support/rollup-chain";

/**
 * The testnet API as its container wires it, over a real Postgres holding captured testnet blocks.
 * Only the follower writes there: the tables the day trackers fill on mainnet are empty.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const BASE = 4_731_000;
const STRANGER = "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd";
const FIXTURES = "src/data/chain/__fixtures__";

describeDb("the testnet API over a real chain", () => {
  let pool: Pool;
  let api: Hono;
  const blocks = readdirSync(FIXTURES)
    .filter((name) => name.startsWith("block-testnet-"))
    .sort()
    .map((name) => JSON.parse(readFileSync(`${FIXTURES}/${name}`, "utf8")) as RpcBlock)
    // Captured apart, and the block list refuses a chain with holes.
    .map((block, i, all) => ({
      ...block,
      height: BASE + i,
      ...(i > 0 ? { previousblockhash: all[i - 1]!.hash } : {}),
      tx: block.tx.map((tx) =>
        tx.coinbase ? { ...tx, coinbase: { ...tx.coinbase, blockHeight: BASE + i } } : tx,
      ),
    }));

  beforeAll(async () => {
    const url = await freshDatabase(DATABASE_URL!, "explorer_v1_testnet_test");
    pool = createPool(url);
    await pool.query(readFileSync("server/schema.sql", "utf8"));
    const chain = new PostgresChainStore(pool, { maintainRichList: false });
    for (const block of blocks) await chain.ingestBlock(parseBlock(block, "testnet"));
    // The coins these blocks spend were made in blocks that are not here.
    await pool.query(
      "UPDATE tx_transparent_io SET address = $1, value_zat = 1000 WHERE value_zat IS NULL",
      [STRANGER],
    );
    await chain.refreshRollups();

    vi.stubEnv("ZCASH_NETWORK", "testnet");
    vi.stubEnv("PUBLIC_API_ENABLED", "1");
    vi.stubEnv("AGENT_ENABLED", "");
    vi.stubEnv("EXPLORER_API_TOKEN", "not-a-token-only-a-test-value-0123456789");
    vi.stubEnv("DATABASE_URL", url);
    vi.stubEnv("NODE_RPC_URL", "");
    const { createV1App } = await import("../app/v1");
    const index = new ChainIndexStore(createPool(url, { max: 4 }));
    const source = new IndexChainSource(index, "testnet");
    // The one answer the node gives that these reads need.
    source.getAddressBalance = async (address) => ({
      kind: "transparent",
      address,
      balanceZat: 5_000,
      totalReceivedZat: 9_000,
      totalSentZat: 4_000,
    });
    api = createV1App({
      store: new MemoryStorePort(),
      publicChainSource: undefined,
      publicIndexSource: source,
      publicChainIndex: index,
      price: undefined,
      stats24h: undefined,
      netmapReader: undefined,
      log: () => undefined,
    })!;
  }, 60_000);
  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool?.end();
  });

  const read = async (path: string) => {
    const res = await api.request(path);
    const text = await res.text();
    expect(res.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
    expect(res.headers.get("X-Zcash-Network"), path).toBe("testnet");
    // Neither the other chain's coin nor its site.
    expect(text, path).not.toMatch(/\d ZEC|\/\/(api\.)?shieldedscan\.xyz/);
    return JSON.parse(text);
  };

  it("answers every endpoint it lists that needs no node", async () => {
    const { rows } = await pool.query("SELECT txid FROM tx WHERE NOT is_coinbase LIMIT 1");
    const { endpoints } = (await read("/v1")) as { endpoints: string[] };
    const paths = endpoints
      .map((line) => line.replace("GET ", ""))
      .filter((path) => !path.startsWith("/v1/mempool/") && !path.endsWith("/unspent"))
      .map((path) =>
        path
          .replace("{address}", STRANGER)
          .replace("{txid}", rows[0].txid)
          .replace("{heightOrHash}", String(BASE + 1))
          .replace(/search$/, `search?q=${BASE + 1}`)
          .replace(/blocks$/, "blocks?limit=5"),
      );
    expect(paths.length).toBeGreaterThan(15);
    for (const path of paths) await read(path);
  });

  it("states the blocks as the node gave them", async () => {
    const { items } = await read("/v1/blocks?limit=5");
    const newest = blocks.toReversed().slice(0, 5);
    expect(items.map((b: { height: number }) => b.height)).toEqual(newest.map((b) => b.height));
    expect(items.map((b: { hash: string }) => b.hash)).toEqual(newest.map((b) => b.hash));
    expect(items.map((b: { txCount: number }) => b.txCount)).toEqual(
      newest.map((b) => b.tx.length),
    );
  });

  it("calls what no job counts there unknown, never zero", async () => {
    expect(await read(`/v1/addresses/${STRANGER}`)).toMatchObject({
      balanceZat: 5_000,
      rank: null,
      txCount: null,
      unknowns: { rank: "unmeasured", txCount: "unmeasured" },
    });
    // No job counts the last day in this test.
    expect(await read("/v1/chain")).toMatchObject({
      height: BASE + blocks.length - 1,
      txCount24h: null,
      fullyShieldedPct24h: null,
    });
  });
});
