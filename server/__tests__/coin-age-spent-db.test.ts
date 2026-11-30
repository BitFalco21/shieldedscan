import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WOKEN_BAND_KEYS } from "@/domain/awakenings";
import { COIN_AGE_BANDS, coinAgeBandIndex, dayBefore } from "@/domain/coin-age";
import { loadWokenSeries, wokenBandSql, wokenSql } from "../awakenings";

/**
 * The woken-band SQL against `coinAgeBandIndex` on a real Postgres, at every edge that can go
 * wrong: month ends, leap days, and the days either side of each band's threshold. Then the whole
 * read over a small matrix.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run server/__tests__/coin-age-spent-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_coin_age_spent_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

describeDb("woken coins", () => {
  let pool: Pool;

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${TEST_DB}`);
    } finally {
      await admin.end();
    }
    pool = new Pool({ connectionString: withDatabase(DATABASE_URL!, TEST_DB) });
    await pool.query(readFileSync("server/schema-chain.sql", "utf8"));
    await pool.query(readFileSync("server/schema.sql", "utf8"));
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("bands every coin as coinAgeBandIndex does on its spend day", async () => {
    // Spend days on and around every month end of 2027-2029 (2028 is a leap year), creations on
    // and either side of each band edge.
    const pairs: [string, string][] = [];
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2030, 0, 1); t += 86_400_000) {
      const spend = new Date(t).toISOString().slice(0, 10);
      const day = Number(spend.slice(8));
      if (day > 2 && day < 27) continue;
      for (const months of [12, 24, 36, 60]) {
        const edge = dayBefore(spend, { months });
        for (const d of [-1, 0, 1]) pairs.push([dayBefore(edge, { days: d }), spend]);
      }
      pairs.push(
        [dayBefore(spend, { days: 400 }), spend],
        [dayBefore(spend, { days: 3000 }), spend],
      );
    }
    const { rows } = await pool.query<{
      c: string;
      s: string;
      woken: boolean;
      band: string | null;
    }>(
      `SELECT c::text, s::text, ${wokenSql("s", "c")} AS woken,
              CASE WHEN ${wokenSql("s", "c")} THEN ${wokenBandSql("s", "c")} END AS band
         FROM unnest($1::date[], $2::date[]) AS p(c, s)`,
      [pairs.map((p) => p[0]), pairs.map((p) => p[1])],
    );
    expect(rows).toHaveLength(pairs.length);
    let checked = 0;
    for (const r of rows) {
      const key = COIN_AGE_BANDS[coinAgeBandIndex(r.c, r.s)]!.key as string;
      const expected = (WOKEN_BAND_KEYS as readonly string[]).includes(key) ? key : null;
      expect([r.c, r.s, r.woken ? r.band : null]).toEqual([r.c, r.s, expected]);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(2000);
  });

  it("reads the matrix by spend day and band, and the unspent bands at the watermark", async () => {
    await pool.query("TRUNCATE coin_age_matrix, coin_age_day, coin_age_state, coin_age_month_end");
    await pool.query(
      `INSERT INTO coin_age_day (day, last_height) VALUES ('2026-11-01', 10), ('2026-11-02', 20)`,
    );
    await pool.query(
      `INSERT INTO coin_age_state (id, applied_height, applied_day, updated_at) VALUES (TRUE, 20, '2026-11-02', 0)`,
    );
    await pool.query(
      `INSERT INTO coin_age_matrix (creation_day, spend_day, value_zat, outputs) VALUES
        ('2025-11-01', '2026-11-01', 100, 1),  -- exactly a year: woken, 1–2 years
        ('2025-11-02', '2026-11-01', 999, 1),  -- a day short of a year: not woken
        ('2021-11-01', '2026-11-01', 7, 2),    -- exactly five years: 5 years or more
        ('2021-11-02', '2026-11-01', 3, 1),    -- a day short of five: 3–5 years
        ('2023-05-01', '2026-11-02', 40, 4),
        ('2024-01-01', NULL, 500, 5),
        ('2026-10-30', NULL, 60, 1)`,
    );
    const s = await loadWokenSeries(pool);
    const rows = s.rows.map((r) => [r.day, r.band, r.valueZat, r.outputs]).sort();
    expect(rows).toEqual([
      ["2026-11-01", "1y2y", 100, 1],
      ["2026-11-01", "3y5y", 3, 1],
      ["2026-11-01", "5y", 7, 2],
      ["2026-11-02", "3y5y", 40, 4],
    ]);
    expect(s.applied).toEqual({ height: 20, day: "2026-11-02" });
    expect(s.days.map((d) => d.day)).toEqual(["2026-11-01", "2026-11-02"]);
    const latest = Object.fromEntries(s.latest!.map((b) => [b.key, b.valueZat]));
    expect(latest["2y3y"]).toBe(500);
    expect(latest["lt1w"]).toBe(60);
  });
});
