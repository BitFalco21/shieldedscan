import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresAttestationStore, type CheckRecord } from "../store";

/**
 * The attestation table against a real Postgres: change detection over verified checks only, the
 * raw document kept for the newest check and each change, and the 24-hour counts.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/attestation/__tests__/store-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_attestation_test";
const HUB = "https://hub.example";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const T0 = 1_800_000_000;
const pcr = (c: string) => c.repeat(96);

function check(n: number, over: Partial<CheckRecord> = {}): CheckRecord {
  return {
    endpoint: HUB,
    checkedAt: T0 + n * 600,
    evidence: "valid",
    connection: "certificate-matches",
    release: "no-reproduced-measurement",
    pcr0: pcr("a"),
    documentSha256: "d".repeat(64),
    tlsCertSha256: "c".repeat(64),
    documentTimestamp: T0 + n * 600,
    claimedCommit: "1".repeat(40),
    nonce: "bm9uY2U=",
    document: Uint8Array.of(n),
    ...over,
  };
}

describeDb("enclave_attestation_check", () => {
  let pool: Pool;
  let store: PostgresAttestationStore;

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
    await pool.query(readFileSync("server/schema.sql", "utf8"));
    store = new PostgresAttestationStore(pool);
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE enclave_attestation_check RESTART IDENTITY");
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("reports off, then never-checked, without reading anything it does not have", async () => {
    expect((await store.report(null, T0)).state).toBe("off");
    expect(await store.report(HUB, T0)).toMatchObject({
      state: "never-checked",
      latest: null,
      measurement: null,
      last24h: { checks: 0, verified: 0 },
    });
  });

  it("counts PCR0 changes across verified checks only, from the newest change", async () => {
    await store.record(check(0));
    await store.record(check(1));
    // A failed check carries no measurement and must not break a run.
    await store.record(
      check(2, { evidence: "bad-signature", pcr0: null, connection: "evidence-not-verified" }),
    );
    await store.record(check(3, { pcr0: pcr("b") }));
    await store.record(check(4, { pcr0: pcr("b") }));
    await store.record(check(5, { pcr0: pcr("a") }));
    await store.record(check(6, { pcr0: pcr("a") }));
    const report = await store.report(HUB, T0 + 6 * 600 + 10);
    expect(report.state).toBe("checked");
    expect(report.measurement).toEqual({
      pcr0: pcr("a"),
      unchangedSince: T0 + 5 * 600,
      changes: 2,
      recordingSince: T0,
    });
    expect(report.lastVerifiedAt).toBe(T0 + 6 * 600);
    expect(report.latest).toMatchObject({
      checkedAt: T0 + 6 * 600,
      evidence: { status: "verified", reason: "valid" },
      connection: { status: "bound", reason: "certificate-matches" },
      release: { status: "not-checked", reason: "no-reproduced-measurement" },
      documentAvailable: true,
    });
    expect(report.last24h).toEqual({ checks: 7, verified: 6 });
  });

  it("keeps documents for the newest check and each change, and drops the rest", async () => {
    for (const [n, c] of [
      [0, "a"],
      [1, "a"],
      [2, "b"],
      [3, "b"],
      [4, "b"],
    ] as const) {
      await store.record(check(n, { pcr0: pcr(c) }));
    }
    const kept = await pool.query<{ checked_at: string }>(
      "SELECT checked_at FROM enclave_attestation_check WHERE document IS NOT NULL ORDER BY checked_at",
    );
    expect(kept.rows.map((r) => Number(r.checked_at))).toEqual([T0, T0 + 2 * 600, T0 + 4 * 600]);
    expect(await store.latestDocument(HUB)).toMatchObject({
      checkedAt: T0 + 4 * 600,
      nonce: "bm9uY2U=",
      document: Buffer.from([4]),
    });
  });

  it("refuses a measurement on unverified evidence", async () => {
    await expect(
      store.record(check(0, { evidence: "bad-signature", connection: "evidence-not-verified" })),
    ).rejects.toThrow();
  });

  it("keeps each endpoint's history apart", async () => {
    await store.record(check(0, { endpoint: "https://other.example" }));
    expect((await store.report(HUB, T0)).state).toBe("never-checked");
  });
});
