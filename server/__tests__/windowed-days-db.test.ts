import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FxPort } from "../fx-rates";
import { PostgresStorePort } from "../postgres-crosschain-store";
import { PostgresAnalyticsData } from "../v1/windowed/data";
import { windowedAnalyticsRoutes } from "../v1/windowed/routes";
import { v1MinersRoutes } from "../v1/miners";
import { v1AddressWindowRoutes } from "../v1/address-windows";
import { freshDatabase } from "./support/rollup-chain";

/**
 * A window whose edge lies far outside the chain, against a real Postgres: a caller that writes a
 * distant `to` for "until now" gets the same answer as one that writes tomorrow, on every endpoint
 * that takes days. Only a database shows this, because the fault is a parameter Postgres types as
 * a 32-bit integer.
 *
 *   docker run -d --name pgtest -e POSTGRES_PASSWORD=test -e POSTGRES_DB=explorer \
 *     -p 55432:5432 postgres:17
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/explorer \
 *     npx vitest run server/__tests__/windowed-days-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const DAY_WINDOW = "from=2026-01-01&to=2099-01-01";
const ALL_TIME = "from=0001-01-01&to=9999-12-31";

describeDb("windows reaching past 2038", () => {
  let pool: Pool;
  let store: PostgresStorePort;
  let app: Hono;

  beforeAll(async () => {
    const url = await freshDatabase(DATABASE_URL!, "explorer_windowed_days_test");
    pool = new Pool({ connectionString: url });
    await pool.query(readFileSync("./server/schema.sql", "utf8"));
    // Wide enough that an all-time window takes the day-totals path rather than the exact count.
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
       SELECT g, 'h' || g, 'p' || g, 1477641360 + g * 1200, 1000, 1
         FROM generate_series(0, 250000) g`,
    );
    await pool.query("ANALYZE block");
    store = new PostgresStorePort(url);
    const fx: FxPort = { offered: () => ["usd"], latest: () => 1, on: async () => 1 };
    app = new Hono();
    app.route("/", windowedAnalyticsRoutes({ data: new PostgresAnalyticsData(pool, store, fx) }));
    app.route("/", v1MinersRoutes({ pool }));
    app.route("/", v1AddressWindowRoutes({ pool }));
  }, 60_000);

  afterAll(async () => {
    await store?.close();
    await pool?.end();
  });

  it.each([
    [`/v1/analytics/activity?${DAY_WINDOW}`],
    [`/v1/analytics/activity?${ALL_TIME}`],
    ["/v1/analytics/activity?from=2098-06-01&to=2099-01-01&interval=day"],
    ["/v1/analytics/activity?from=2020-01-01&to=2039-12-01&interval=month"],
    [`/v1/analytics/shielding-flow?${DAY_WINDOW}`],
    [`/v1/analytics/shielding-flow?${ALL_TIME}`],
    [`/v1/analytics/migrations?${DAY_WINDOW}`],
    [`/v1/analytics/migrations?${ALL_TIME}`],
    [`/v1/crosschain/aggregate?${ALL_TIME}`],
    [`/v1/analytics/miners?${ALL_TIME}`],
    [`/v1/addresses/t1VLctvA2nQuSKK7CfFAiq7GsEjLiCEzDE5/activity?${ALL_TIME}`],
  ])("%s answers", async (path) => {
    const res = await app.request(path);
    expect(res.status, await res.text()).toBe(200);
  });
});
