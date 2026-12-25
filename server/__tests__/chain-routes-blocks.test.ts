import { describe, expect, it, vi } from "vitest";
import { blockSummaryOf } from "@/domain";
import { blocks } from "@/fixtures/blocks";
import type { BlockRowsReader } from "../block-list";
import type { NodeChainSource } from "../chain-source";
import { chainRoutes } from "../chain-routes";
import type { ChainIndexStore } from "../chain-index-store";

/**
 * `/chain/blocks` and `/chain/blocks/latest`, the site's two block lists, at the HTTP boundary:
 * what each asks the shared list (`block-list.ts`, tested there) and what it sends. The rows are
 * list rows, and nothing but the page travels: `feesStated` is the public API's business.
 */
const rows = blocks.slice(0, 3).map(blockSummaryOf);

function app() {
  const blockRows = vi.fn<BlockRowsReader>(async () => ({
    items: rows,
    nextCursor: "next",
    prevCursor: null,
    feesStated: true,
  }));
  return { blockRows, routes: chainRoutes({} as NodeChainSource, { blockRows }) };
}

describe("/chain/blocks", () => {
  it("forwards the cursor and a bounded size, and sends the page alone", async () => {
    const { blockRows, routes } = app();
    const res = await routes.request("/chain/blocks?before=abc&limit=5000");

    expect(blockRows).toHaveBeenCalledExactlyOnceWith({
      before: "abc",
      after: undefined,
      limit: 100,
    });
    expect(await res.json()).toEqual({ items: rows, nextCursor: "next", prevCursor: null });
  });

  it("sends the newest rows as a bare list for the homepage", async () => {
    const { blockRows, routes } = app();
    const res = await routes.request("/chain/blocks/latest?count=3");

    expect(blockRows).toHaveBeenCalledExactlyOnceWith({ limit: 3 });
    expect(await res.json()).toEqual(rows);
  });
});

describe("/chain/blocks/:id", () => {
  it("does not serve a block a reorg replaced, which the node may still hold", async () => {
    const block = blocks[0]!;
    const replacing = { ...block, hash: "f".repeat(64) };
    const ask = async (current: typeof block, stored: string | null) => {
      const source = {
        getBlock: async (id: string) => (id === block.hash ? block : current),
      } as unknown as NodeChainSource;
      const chainIndex = {
        blockAt: async () => {
          if (stored === null) throw new Error("the index is down");
          return { pools: { hash: stored } };
        },
      } as unknown as ChainIndexStore;
      const blockRows = vi.fn<BlockRowsReader>();
      const routes = chainRoutes(source, { blockRows, chainIndex });
      return (await routes.request(`/chain/blocks/${block.hash}`)).status;
    };
    expect(await ask(block, block.hash)).toBe(200);
    expect(await ask(replacing, replacing.hash)).toBe(404);
    // The index is behind and still holds the old block, or cannot answer: the node decides.
    expect(await ask(block, "e".repeat(64))).toBe(200);
    expect(await ask(block, null)).toBe(200);
  });

  it("reads the mempool once for readers who ask together", async () => {
    const listMempool = vi.fn(async () => ({ items: [], totalPages: 0 }));
    const routes = chainRoutes({ listMempool } as unknown as NodeChainSource, {
      blockRows: vi.fn<BlockRowsReader>(),
    });
    await Promise.all([1, 2, 3].map(() => routes.request("/chain/mempool?page=1")));
    await routes.request("/chain/mempool?page=2");
    expect(listMempool).toHaveBeenCalledTimes(2);
  });
});
