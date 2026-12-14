// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chainColumnAdditions } from "../import";

const SQL = readFileSync(join(__dirname, "../../schema-chain.sql"), "utf8");

describe("chainColumnAdditions", () => {
  it("finds the NU8 columns the readers select unconditionally", () => {
    const found = chainColumnAdditions(SQL).map((s) => s.replace(/\s+/g, " "));
    for (const column of [
      "block ADD COLUMN IF NOT EXISTS fdldf_pool_zat BIGINT;",
      "block ADD COLUMN IF NOT EXISTS nsm_delta_zat BIGINT;",
      "tx ADD COLUMN IF NOT EXISTS nsm_delta_zat BIGINT;",
      "tx_transparent_io ADD COLUMN IF NOT EXISTS pq_lock TEXT;",
    ]) {
      expect(found).toContain(`ALTER TABLE ${column}`);
    }
  });

  it("takes only whole one-line additions, never another statement", () => {
    for (const s of chainColumnAdditions(SQL)) {
      expect(s).toMatch(/^ALTER TABLE \w+ ADD COLUMN IF NOT EXISTS [^;\n]+;$/);
    }
    expect(
      chainColumnAdditions("CREATE TABLE t (a INT);\nALTER TABLE t ADD COLUMN b INT;"),
    ).toEqual([]);
  });
});
