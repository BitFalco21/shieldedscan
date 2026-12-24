import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Hono } from "hono";
import { Pool } from "pg";
import { ADDRESS_LABELS, MINING_POOL_LABELS } from "@/domain";
import { loadLabelledBalances } from "../network-routes";
import { MemoryStorePort } from "../crosschain-store";
import { v1Routes } from "../v1/routes";
import type { V1Labels } from "../v1/dto";

/**
 * The labelled-address balances behind the agent's label guide, against a real database.
 *
 * The states are the point: a balance row (a balance and a rank counted among every holder,
 * labelled or not), and no row at all (the index keeps rows only while positive, so that is a
 * measured zero, not a gap). The table has no `rank` column here: nothing may read one.
 *
 * Skips without TEST_DATABASE_URL:
 *
 *   docker run -d --name pg-test -e POSTGRES_PASSWORD=test -e POSTGRES_USER=test \
 *     -e POSTGRES_DB=test -p 55433:5432 postgres:17
 *   TEST_DATABASE_URL=postgres://test:test@127.0.0.1:55433/test \
 *     npx vitest run server/__tests__/labelled-balances.test.ts
 */

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

async function createTestDatabase(url: string): Promise<string> {
  const name = "explorer_labelled_balances_test";
  const admin = new Pool({ connectionString: withDatabase(url, "postgres"), max: 1 });
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  return withDatabase(url, name);
}

describeDb("labelled-address balances", () => {
  let v1: Hono;
  let pool: Pool;
  const [ranked, behind, absent] = Object.keys(ADDRESS_LABELS) as [string, string, string];
  /** Unlike any plausible tip, so a route that substituted the chain height would fail. */
  const RANK_HEIGHT = 3_400_001;

  beforeAll(async () => {
    const url = await createTestDatabase(DATABASE_URL!);
    pool = new Pool({ connectionString: url, max: 2 });
    await pool.query(`CREATE TABLE chain_address_balance (
        address      TEXT PRIMARY KEY,
        balance_zat  BIGINT NOT NULL,
        received_zat BIGINT NOT NULL,
        first_height INTEGER NOT NULL,
        last_height  INTEGER NOT NULL,
        tx_count     BIGINT)`);
    await pool.query(
      `INSERT INTO chain_address_balance
         (address, balance_zat, received_zat, first_height, last_height)
       VALUES ($1, 43892090013445, 43892090013445, 1, 1),
              ('t1notlabelled', 9999999999999, 9999999999999, 1, 1),
              ($2, 2869648329284, 2869648329284, 1, 1),
              ('t1smaller', 999, 999, 1, 1)`,
      [ranked, behind],
    );
    // Read for post-quantum holders; none here (`rich-list-pq-db.test.ts` has them).
    await pool.query(`CREATE TABLE tx_transparent_io (
        txid TEXT, io TEXT, value_zat BIGINT, block_height INTEGER, pq_lock TEXT)`);
    await pool.query(`CREATE TABLE chain_rich_list_meta (
        computed_height  INTEGER NOT NULL,
        unattributed_zat BIGINT NOT NULL)`);
    await pool.query("INSERT INTO chain_rich_list_meta VALUES ($1, 0)", [RANK_HEIGHT]);
    v1 = v1Routes({ store: new MemoryStorePort(), pool, enabledProtocols: {} });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("reads each address in the order asked, ranked among every holder", async () => {
    const body = await loadLabelledBalances(pool, [absent, ranked, behind]);
    expect(body).toEqual({
      rankAsOfHeight: RANK_HEIGHT,
      items: [
        { address: absent, balanceZat: 0, rank: null },
        { address: ranked, balanceZat: 43_892_090_013_445, rank: 1 },
        // Third: an unlabelled holder sits between the two labelled ones.
        { address: behind, balanceZat: 2_869_648_329_284, rank: 3 },
      ],
    });
  });

  it("serves the same figures publicly at /v1/labels, each with its source", async () => {
    const response = await v1.request("/v1/labels");
    expect(response.status).toBe(200);
    const body = (await response.json()) as V1Labels;
    // Every labelled address, then every mining-pool payout address, as the route lists them.
    expect(body.labels.map((label) => label.address)).toEqual([
      ...Object.keys(ADDRESS_LABELS),
      ...Object.keys(MINING_POOL_LABELS),
    ]);
    const byAddress = new Map(body.labels.map((label) => [label.address, label]));
    expect(byAddress.get(ranked)).toMatchObject({ balanceZat: 43_892_090_013_445, rank: 1 });
    expect(byAddress.get(behind)).toMatchObject({ rank: 3 });
    expect(byAddress.get(behind)!.unknowns).toBeUndefined();
    expect(byAddress.get(absent)).toMatchObject({
      balanceZat: 0,
      unknowns: { rank: "nonexistent" },
    });
    expect(byAddress.get(ranked)).not.toHaveProperty("source");
    expect(body.rankHeight).toBe(RANK_HEIGHT);
  });
});
