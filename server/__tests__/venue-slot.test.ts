import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { venueSlot } from "../venue-slot";

/** The shared venue request slot against a real Postgres, in a database of its own. */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

describeDb("venueSlot", () => {
  const name = "explorer_venue_slot_test";
  let pool: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      await admin.query(`CREATE DATABASE ${name}`);
    } finally {
      await admin.end();
    }
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, name), max: 2 });
    await pool.query(
      `CREATE TABLE venue_request_slot (venue TEXT PRIMARY KEY, next_at_ms BIGINT NOT NULL)`,
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("answers no wait on a free slot, then spaces the next caller by the interval", async () => {
    const reserve = venueSlot(pool, "spacing", 5_000);
    expect(await reserve()).toBe(0);
    const second = await reserve();
    expect(second).toBeGreaterThan(4_900);
    expect(second).toBeLessThanOrEqual(5_000);
  });

  it("pulls a row stored far ahead back to the cap instead of holding callers until then", async () => {
    await pool.query(
      `INSERT INTO venue_request_slot VALUES ('ahead',
         (extract(epoch FROM clock_timestamp()) * 1000)::bigint + 3600000)`,
    );
    const reserve = venueSlot(pool, "ahead", 5_000);
    expect(await reserve()).toBeLessThanOrEqual(60_000);
    const { rows } = await pool.query<{ ahead_ms: string }>(
      `SELECT next_at_ms - (extract(epoch FROM clock_timestamp()) * 1000)::bigint AS ahead_ms
         FROM venue_request_slot WHERE venue = 'ahead'`,
    );
    expect(Number(rows[0]!.ahead_ms)).toBeLessThanOrEqual(65_000);
  });

  it("answers no wait when the table is missing, so a poller never stalls on it", async () => {
    const other = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      expect(await venueSlot(other, "missing", 5_000)()).toBe(0);
    } finally {
      await other.end();
    }
  });
});
