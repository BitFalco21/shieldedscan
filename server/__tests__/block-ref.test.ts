import { describe, expect, it, vi } from "vitest";
import type { ChainIndexStore } from "../chain-index-store";
import type { NodeChainSource } from "../chain-source";
import { MemoryStorePort } from "../crosschain-store";
import { chainRoutes } from "../chain-routes";
import { v1Routes, type V1ChainPort } from "../v1/routes";

/**
 * Naming a block costs the index one key lookup, never a whole block from the node, on every route
 * that needs only its height and hash. The node still answers for what the index does not hold.
 */

const HASH = "ab".repeat(32);
/** What each pool held after block 100, long before any shielded pool but Sprout. */
const HELD = {
  transparent: 5_000,
  sprout: 70,
  sapling: null,
  orchard: null,
  ironwood: null,
  lockbox: null,
  fdldf: null,
};
const EMPTY = { items: [], nextCursor: null, prevCursor: null };

function harness(stored: { height: number; hash: string } | null, over: object = {}) {
  const getBlock = vi.fn(async (id: string) =>
    id === "100" || id === HASH ? { height: 100, hash: HASH } : undefined,
  );
  const listBlockTransactions = vi.fn(async () => EMPTY);
  const index = {
    blockAt: async (h: number) =>
      stored?.height === h ? { pools: { ...stored, pools: HELD } } : undefined,
    blockHeightByHash: async (h: string) => (stored?.hash === h ? stored.height : null),
    txBlocks: async () => new Map(),
    listBlockTransactions,
    ...over,
  } as unknown as ChainIndexStore;
  const node = { getBlock, getRawTransactionHex: async () => undefined };
  const v1 = v1Routes({
    chain: node as unknown as V1ChainPort,
    store: new MemoryStorePort(),
    enabledProtocols: {},
    chainIndex: index,
  });
  const site = chainRoutes(node as unknown as NodeChainSource, { chainIndex: index });
  return { v1, site, getBlock, listBlockTransactions };
}

describe("a block named by height or hash", () => {
  it.each([["100"], [HASH], [HASH.toUpperCase()]])(
    "pages the transactions of %s without asking the node",
    async (id) => {
      const { v1, site, getBlock, listBlockTransactions } = harness({ height: 100, hash: HASH });
      expect((await v1.request(`/v1/blocks/${id}/transactions`)).status).toBe(200);
      expect((await site.request(`/chain/blocks/${id}/transactions`)).status).toBe(200);
      expect(listBlockTransactions).toHaveBeenCalledTimes(2);
      for (const call of listBlockTransactions.mock.calls as unknown[][]) expect(call[0]).toBe(100);
      expect(getBlock).not.toHaveBeenCalled();
    },
  );

  it.each([["100"], [HASH]])("finds %s in a search without asking the node", async (q) => {
    const { v1, getBlock } = harness({ height: 100, hash: HASH });
    const body = await (await v1.request(`/v1/search?q=${q}`)).json();
    expect(body.resolvesTo).toEqual({ type: "block", height: 100, hash: HASH });
    expect(getBlock).not.toHaveBeenCalled();
  });

  it("asks the node for a block the index has not stored, or could not read", async () => {
    const broken = async () => {
      throw new Error("connection refused");
    };
    for (const h of [
      harness(null),
      harness(null, { blockAt: broken, blockHeightByHash: broken }),
    ]) {
      const body = await (await h.v1.request("/v1/search?q=100")).json();
      expect(body.resolvesTo).toEqual({ type: "block", height: 100, hash: HASH });
      expect((await h.v1.request(`/v1/blocks/${HASH}/transactions`)).status).toBe(200);
    }
  });

  it("answers 404 when neither knows it", async () => {
    const { v1, site } = harness({ height: 100, hash: HASH });
    expect((await v1.request("/v1/blocks/101/transactions")).status).toBe(404);
    expect((await v1.request("/v1/blocks/not-a-block/transactions")).status).toBe(404);
    expect((await site.request("/chain/blocks/101/transactions")).status).toBe(404);
  });
});

describe("GET /v1/blocks/:id", () => {
  const row = (hash: string) => ({
    height: 100,
    hash,
    prevHash: "cd".repeat(32),
    timestamp: 1_700_000_000,
    sizeBytes: 1,
    difficulty: 1,
    txCount: 1,
    miner: { kind: "unknown" },
    coinbaseTag: null,
    fundingStreams: [],
    blockRewardZat: 0,
    totalFeeZat: 0,
    composition: { transparent: 1, mixed: 0, shielded: 0 },
    pools: [],
  });

  it("is answered by the index, and by the node when another block holds the height", async () => {
    const same = harness({ height: 100, hash: HASH }, { blockSummaries: async () => [row(HASH)] });
    expect((await same.v1.request("/v1/blocks/100")).status).toBe(200);
    expect(same.getBlock).not.toHaveBeenCalled();

    const replaced = harness(
      { height: 100, hash: HASH },
      { blockSummaries: async () => [row("ef".repeat(32))] },
    );
    await replaced.v1.request("/v1/blocks/100");
    expect(replaced.getBlock).toHaveBeenCalledTimes(1);
  });
});
