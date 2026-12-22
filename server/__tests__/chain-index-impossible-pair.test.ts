import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { ChainIndexStore } from "../chain-index-store";

describe("a coinbase with the sprout pool", () => {
  it("is an empty page without a query", async () => {
    const query = vi.fn();
    const store = new ChainIndexStore({ query } as unknown as Pool);
    const page = await store.listChainTransactions("coinbase", { limit: 25 }, { pool: "sprout" });
    expect(page).toEqual({ items: [], nextCursor: null, prevCursor: null });
    expect(query).not.toHaveBeenCalled();
  });
});
