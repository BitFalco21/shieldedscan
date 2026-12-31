import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPqAddress, type Transaction } from "@/domain";
import type { ChainIndexStore } from "../chain-index-store";
import { MemoryStorePort } from "../crosschain-store";
import { V1_SERIES_PATHS } from "../v1/analytics-series";
import { V1_MEMPOOL_TRANSACTIONS_PATH } from "../v1/mempool-transactions";
import { servedOn } from "../v1/network-surface";
import { type V1ChainPort, type V1Deps, v1Routes } from "../v1/routes";

/**
 * `/v1` on testnet: it serves what is right there and nothing else, names its chain, and never lets
 * the other network's address read as one that was never used.
 */

const MAINNET = "t1a7HnBdsBSvkGZQXD5vPYqoWRvnpG555Jy";
const TESTNET = "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd";
const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
const TXID = "ab".repeat(32);
const TX = {
  txid: TXID,
  blockHeight: 100,
  blockHash: "cd".repeat(32),
  timestamp: 1_500_000_000,
  isCoinbase: false,
  version: 5,
  sizeBytes: 1_000,
  lockTime: 0,
  expiryHeight: null,
  rawHex: null,
  feeZat: 10_000,
  bindingSigValid: null,
  transparentInputs: [{ address: "tmBsTi2xWTjUdEXnuTceL7fecEQKeWaPDJd", valueZat: 500_010_000 }],
  transparentOutputs: [{ address: "t26YoyZ1iPgiMEWL4zGUm74eVWfhyDMXzY2", valueZat: 500_000_000 }],
  sprout: null,
  sapling: null,
  orchard: null,
  ironwood: null,
} as Transaction;

const chain = {
  getChainFacts: async () => ({
    height: 4_807_512,
    bestBlockHash: "00".repeat(32),
    lastBlockTimestamp: 1_798_000_000,
    circulatingSupplyZat: 1,
  }),
  getTransaction: async () => TX,
  getBlock: async () => undefined,
  getAddressBalance: async (address: string) => ({
    kind: "transparent",
    address,
    balanceZat: 5,
    totalReceivedZat: 5,
    totalSentZat: 0,
  }),
  getMempoolStats: async () => ({
    pendingCount: 0,
    totalSizeBytes: 0,
    medianFeeZat: null,
    medianFeeRateZatPerByte: null,
    composition: null,
  }),
} as unknown as V1ChainPort;

const app = (network: "mainnet" | "testnet", extra: Partial<V1Deps> = {}) =>
  v1Routes({
    chain,
    network,
    store: new MemoryStorePort(),
    // Both present, as a mistake in the wiring would leave them.
    extras: { price: { current: () => ({ usd: 500, change24hPct: 1 }) } },
    enabledProtocols: { maya: true },
    ...extra,
  });

const endpoints = async (api: ReturnType<typeof app>): Promise<string[]> =>
  ((await (await api.request("/v1")).json()) as { endpoints: string[] }).endpoints.map((line) =>
    line.replace("GET ", ""),
  );
const filled = (template: string) =>
  template.replace("{txid}", TXID).replace("{address}", TESTNET).replace("{heightOrHash}", "1");

describe("what /v1 serves on testnet", () => {
  it("lists only what answers, and answers only what it lists", async () => {
    const api = app("testnet");
    const listed = await endpoints(api);
    expect(listed.length).toBeGreaterThan(15);
    for (const template of listed) {
      const res = await api.request(filled(template));
      expect(await res.text(), template).not.toContain("no such endpoint");
    }
    const absent = (await endpoints(app("mainnet"))).filter((t) => !listed.includes(t));
    for (const template of [
      ...["/v1/prices/daily", "/v1/labels", "/v1/rich-list", "/v1/reference"],
      ...["/v1/reorgs", "/v1/reorgs/summary"],
      ...["/v1/network/halving", "/v1/network/fees", "/v1/crosschain/transfers"],
    ]) {
      expect(absent).toContain(template);
    }
    for (const template of absent) {
      const res = await api.request(filled(template));
      expect(res.status, template).toBe(404);
      expect(await res.text(), template).toContain("no such endpoint on testnet");
    }
  });

  it("keeps an endpoint nobody has checked there out, mounted or not", async () => {
    const { Hono } = await import("hono");
    const routes = new Hono().get("/v1/new-thing", (c) => c.json({}));
    const extensions = [{ routes, endpoints: ["/v1/new-thing"] }];
    const api = app("testnet", { extensions });
    expect((await api.request("/v1/new-thing")).status).toBe(404);
    expect(await endpoints(api)).not.toContain("/v1/new-thing");
    expect((await app("mainnet", { extensions }).request("/v1/new-thing")).status).toBe(200);
  });

  it("states no price, no swap and no mainnet or onion host", async () => {
    const api = app("testnet");
    for (const path of ["/v1", "/v1/status", "/v1/chain", `/v1/transactions/${TXID}`]) {
      const res = await api.request(path);
      expect(res.status, path).toBe(200);
      const text = JSON.stringify([await res.json(), [...res.headers]]);
      expect(text, path).not.toMatch(/priceUsd|priceChange|"crosschain"|venues|\.onion/);
      expect(text, path).not.toMatch(/\/\/(api\.)?shieldedscan\.xyz/);
    }
    const mainnet = await (await app("mainnet").request("/v1/status")).json();
    expect(mainnet).toMatchObject({ priceUsd: 500, crosschain: {} });
    const text = async (net: "mainnet" | "testnet") =>
      (
        (await (await app(net).request(`/v1/transactions/${TXID}`)).json()) as {
          summary: { text: string };
        }
      ).summary.text;
    expect(await text("testnet")).toMatch(/\d TAZ/);
    expect(await text("testnet")).not.toContain("ZEC");
    expect(await text("mainnet")).toMatch(/\d ZEC/);
    const tx = await (await app("mainnet").request(`/v1/transactions/${TXID}`)).json();
    expect(tx).toMatchObject({ crosschain: { total: 0 } });
  });

  it("offers no file", async () => {
    const res = await app("testnet").request("/v1/blocks?format=csv");
    expect(res.status).toBe(400);
  });
});

describe("the chain an answer is about", () => {
  it.each(["mainnet", "testnet"] as const)(
    "%s is named in a header and in GET /v1",
    async (net) => {
      const api = app(net);
      for (const path of ["/v1", "/v1/status", "/v1/nothing-here", "/v1/status?x=1"]) {
        const res = await api.request(path);
        expect(res.headers.get("X-Zcash-Network"), path).toBe(net);
        expect(res.headers.get("Access-Control-Expose-Headers")).toContain("X-Zcash-Network");
      }
      expect(await (await api.request("/v1")).json()).toMatchObject({ network: net });
      // A client that polls with the tag it was given, and one that tries to write.
      const etag = (await api.request("/v1/chain")).headers.get("ETag") ?? "";
      const same = await api.request("/v1/chain", { headers: { "If-None-Match": etag } });
      expect([same.status, same.headers.get("X-Zcash-Network")]).toEqual([304, net]);
      const post = await api.request("/v1/chain", { method: "POST" });
      expect([post.status, post.headers.get("X-Zcash-Network")]).toEqual([405, net]);
    },
  );

  it.each([
    ["testnet", MAINNET, "https://api.shieldedscan.xyz"],
    ["testnet", canonicalPqAddress(LOCK, "mainnet"), "https://api.shieldedscan.xyz"],
    ["mainnet", TESTNET, "https://api-testnet.shieldedscan.xyz"],
    ["mainnet", canonicalPqAddress(LOCK, "testnet"), "https://api-testnet.shieldedscan.xyz"],
  ] as const)("on %s, %s is refused with the host to ask", async (net, address, host) => {
    for (const path of [
      `/v1/addresses/${address}`,
      `/v1/addresses/${address}/transactions`,
      `/v1/search?q=${address}`,
    ]) {
      const res = await app(net).request(path);
      expect(res.status, path).toBe(400);
      expect(await res.text(), path).toContain(`ask ${host}`);
    }
  });

  it("answers its own addresses, and a shielded one of either network", async () => {
    expect((await app("testnet").request(`/v1/addresses/${TESTNET}`)).status).toBe(200);
    expect((await app("mainnet").request(`/v1/addresses/${MAINNET}`)).status).toBe(200);
    for (const shielded of [`zs1${"q".repeat(75)}`, `ztestsapling1${"q".repeat(75)}`]) {
      for (const net of ["mainnet", "testnet"] as const) {
        expect((await app(net).request(`/v1/addresses/${shielded}`)).status).toBe(200);
      }
    }
  });

  it("does not say an address holds nothing when its rich list was never built", async () => {
    const ranked = async (height: number) => {
      const pool = {
        query: async () => ({ rows: [{ height, balance_zat: null, ahead: 0, tx_count: null }] }),
        connect: async () => {
          throw new Error("not in this test");
        },
      } as unknown as Pool;
      const chainIndex = {
        addressActivityExtent: async () => null,
        pqBalances: async () => [],
      } as unknown as ChainIndexStore;
      const res = await app("testnet", { pool, chainIndex }).request(`/v1/addresses/${TESTNET}`);
      return (await res.json()) as { rank: null; unknowns: Record<string, string> };
    };
    expect((await ranked(0)).unknowns.rank).toBe("unmeasured");
  });
});

/** The API's own wiring, as the testnet container starts it. */
describe("the testnet API as it is configured", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("ZCASH_NETWORK", "testnet");
    vi.stubEnv("PUBLIC_API_ENABLED", "1");
    vi.stubEnv("AGENT_ENABLED", "");
    vi.stubEnv("EXPLORER_API_TOKEN", "not-a-token-only-a-test-value-0123456789");
    // Nothing listens there: no test here may reach a database or a node.
    vi.stubEnv("DATABASE_URL", "postgres://127.0.0.1:1/none");
    vi.stubEnv("NODE_RPC_URL", "http://127.0.0.1:1");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("mounts every endpoint the testnet list names", async () => {
    const { createV1App } = await import("../app/v1");
    const api = createV1App({
      store: new MemoryStorePort(),
      publicChainSource: undefined,
      publicChainIndex: undefined,
      price: undefined,
      stats24h: undefined,
      netmapReader: undefined,
      log: () => undefined,
    })!;
    const listed = await endpoints(api as ReturnType<typeof app>);
    const { Hono } = await import("hono");
    expect(api).toBeInstanceOf(Hono);
    const extensions = [...V1_SERIES_PATHS, V1_MEMPOOL_TRANSACTIONS_PATH].filter((t) =>
      servedOn("testnet", t),
    );
    expect(extensions).toHaveLength(4);
    expect(listed).toEqual(expect.arrayContaining(extensions));
    for (const template of listed) {
      const text = await (await api.request(filled(template))).text();
      expect(text, template).not.toContain("no such endpoint");
    }
  }, 30_000); // loading the whole API is most of it
});
