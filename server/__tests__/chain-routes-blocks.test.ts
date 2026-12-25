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
    const source = { getBlock: async () => block } as unknown as NodeChainSource;
    const ask = async (stored: string | undefined, id: string) => {
      const chainIndex = {
        blockAt: async () => (stored === undefined ? undefined : { pools: { hash: stored } }),
      } as unknown as ChainIndexStore;
      const blockRows = vi.fn<BlockRowsReader>();
      return (await chainRoutes(source, { blockRows, chainIndex }).request(`/chain/blocks/${id}`))
        .status;
    };
    expect(await ask(block.hash, block.hash)).toBe(200);
    expect(await ask("f".repeat(64), block.hash)).toBe(404);
    // The newest block or two, which the index does not hold yet.
    expect(await ask(undefined, block.hash)).toBe(200);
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
