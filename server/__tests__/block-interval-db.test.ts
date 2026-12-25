import { afterAll, beforeAll, expect, it, describe } from "vitest";
import { Pool } from "pg";
import "../pg-types";
import { observedBlockIntervalSeconds } from "../network-routes";

const DATABASE_URL = process.env.TEST_DATABASE_URL;
const NAME = "explorer_block_interval_test";

/** Blocks 75 seconds apart, a few of them stamped an hour ahead by their miner. */
(DATABASE_URL ? describe : describe.skip)("observedBlockIntervalSeconds", () => {
  let pool: Pool;
  beforeAll(async () => {
    const admin = new Pool({ connectionString: DATABASE_URL, max: 1 });
    await admin.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${NAME}`);
    await admin.end();
    const own = new URL(DATABASE_URL!);
    own.pathname = `/${NAME}`;
    pool = new Pool({ connectionString: own.toString() });
    await pool.query("CREATE TABLE block (height INTEGER PRIMARY KEY, timestamp BIGINT NOT NULL)");
    await pool.query(
      `INSERT INTO block SELECT h, 1700000000 + h * 75 + CASE WHEN h % 50 = 0 THEN 3000 ELSE 0 END
         FROM generate_series(3000001, 3005001) h`,
    );
  });
  afterAll(() => pool.end());

  it("is not lengthened by blocks stamped ahead of their time", async () => {
    expect(await observedBlockIntervalSeconds(pool)).toBeCloseTo(75, 0);
  });
});
