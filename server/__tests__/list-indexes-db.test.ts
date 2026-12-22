import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POOL_NAMES, type TxKindFilter } from "@/domain";
import { ChainIndexStore } from "../chain-index-store";
import { PostgresStorePort } from "../postgres-crosschain-store";
import { freshDatabase } from "./support/rollup-chain";

/**
 * A list narrowed to something rare must seek the rows it wants, not walk past everything else.
 * Each test takes the statement the store really sends and asks Postgres to run it with the store's
 * own bound parameters, over a table where the matching rows are a tiny share.
 *
 *   docker run -d --name pgtest -e POSTGRES_PASSWORD=test -e POSTGRES_DB=explorer \
 *     -p 55432:5432 postgres:17
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/explorer \
 *     npx vitest run server/__tests__/list-indexes-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

/** The columns that make a row use each pool: whole bundles, as the schema's checks require. */
const BUNDLE = {
  sprout: { columns: "sprout_joinsplits", values: "1" },
  sapling: {
    columns: "sapling_spends, sapling_outputs, sapling_value_balance_zat",
    values: "0, 1, 0",
  },
  orchard: { columns: "orchard_actions, orchard_value_balance_zat", values: "2, 0" },
  ironwood: { columns: "ironwood_actions, ironwood_value_balance_zat", values: "2, 0" },
} as const;

const COMMON_ROWS = 20_000;

/** The statement and parameters `run` sends through `pool`, for EXPLAIN to replay. */
async function captured(pool: Pool, matching: RegExp, run: () => Promise<unknown>) {
  const spy = vi.spyOn(pool, "query");
  try {
    await run();
    const call = (spy.mock.calls as unknown as [string, unknown[]][]).find(([sql]) =>
      matching.test(sql),
    );
    if (!call) throw new Error("the store sent no such statement");
    return { sql: call[0], params: call[1] };
  } finally {
    spy.mockRestore();
  }
}

async function planOf(pool: Pool, q: { sql: string; params: unknown[] }): Promise<string> {
  const { rows } = await pool.query<{ "QUERY PLAN": string }>(
    `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) ${q.sql}`,
    q.params,
  );
  return rows.map((r) => r["QUERY PLAN"]).join("\n");
}

describeDb("a kind or direction that is rare within a pool", () => {
  let pool: Pool;
  let store: ChainIndexStore;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: await freshDatabase(DATABASE_URL!, "explorer_list_indexes_test"),
    });
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
       VALUES (1, repeat('a', 64), repeat('b', 64), 1600000000, 1000, 1)`,
    );
    for (const name of POOL_NAMES) {
      const { columns, values } = BUNDLE[name];
      const insert = (tag: string, kind: string, direction: string, count: number, from: number) =>
        pool.query(
          `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, direction, size_bytes,
                           version, ${columns})
           SELECT '${tag}-${name}-' || g, 1, ${from} + g, ${kind === "coinbase"}, '${kind}',
                  ${direction}, 200, 5, ${values}
             FROM generate_series(1, ${count}) g`,
        );
      // Newer rows of the common kind sit in front of the few rare ones, which is what makes
      // walking the pool's own index expensive.
      await insert("common", "mixed", "'unshielding'", COMMON_ROWS, 1_700_000_000);
      await insert("rare", "mixed", "'shielding'", 5, 1_600_000_000);
      if (name !== "sprout") await insert("mined", "coinbase", "NULL", 5, 1_600_000_000);
    }
    await pool.query("ANALYZE tx");
    store = new ChainIndexStore(pool);
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  const listPlan = async (kind: TxKindFilter, name: (typeof POOL_NAMES)[number]) => {
    const q = await captured(pool, /FROM tx\s+WHERE/, () =>
      store.listChainTransactions(kind, { limit: 25 }, { pool: name }),
    );
    return planOf(pool, q);
  };

  it.each(POOL_NAMES.map((n) => [n]))("shielding into %s seeks the pair's index", async (name) => {
    const plan = await listPlan("shielding", name);
    expect(plan).toContain(`tx_direction_${name}_keyset_idx`);
    expect(plan).not.toMatch(/Rows Removed by Filter: \d{3,}/);
    const page = await store.listChainTransactions("shielding", { limit: 25 }, { pool: name });
    expect(page.items).toHaveLength(5);
  });

  it.each(POOL_NAMES.filter((n) => n !== "sprout").map((n) => [n]))(
    "coinbase into %s seeks the pair's index",
    async (name) => {
      const plan = await listPlan("coinbase", name);
      expect(plan).toContain(`tx_coinbase_${name}_keyset_idx`);
      expect(plan).not.toMatch(/Rows Removed by Filter: \d{3,}/);
      const page = await store.listChainTransactions("coinbase", { limit: 25 }, { pool: name });
      expect(page.items).toHaveLength(5);
    },
  );
});

describeDb("cross-chain transfers of one counterpart chain", () => {
  let url: string;
  let pool: Pool;

  beforeAll(async () => {
    url = await freshDatabase(DATABASE_URL!, "explorer_transfer_indexes_test");
    pool = new Pool({ connectionString: url });
    await pool.query(readFileSync("./server/schema.sql", "utf8"));
    await pool.query(
      `INSERT INTO crosschain_transfer
         (id, protocol, direction, status, timestamp, counterpart_chain, counterpart_asset,
          counterpart_is_synthetic, zec_amount_zat, first_seen_at, updated_at)
       SELECT 'id' || g, 'maya', 'in', 'completed', 1700000000 + g,
              CASE WHEN g <= 3 THEN 'DOGE' ELSE 'BTC' END, 'BTC', false, g, 0, 0
         FROM generate_series(1, 20000) g`,
    );
    await pool.query("ANALYZE crosschain_transfer");
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it.each([
    ["one with no transfers", "NOPE", 0],
    ["one with a few old ones", "DOGE", 3],
  ])("seeks %s instead of walking the table", async (_name, chain, count) => {
    const store = new PostgresStorePort(url);
    // The store owns its pool, so its statement is taken where every pool sends one.
    const spy = vi.spyOn(Pool.prototype, "query");
    const page = await store.list({ limit: 25 }, { counterpartChains: [chain] });
    const [sql, params] = (spy.mock.calls as unknown as [string, unknown[]][])[0]!;
    spy.mockRestore();
    await store.close();
    expect(page.items).toHaveLength(count);
    const plan = await planOf(pool, { sql, params });
    expect(plan).toContain("crosschain_transfer_chain_keyset_idx");
    expect(plan).not.toMatch(/Rows Removed by Filter: \d{3,}/);
    expect(plan).not.toContain("Sort");
  });
});
