import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentBudget } from "../agent/budget";
import { PostgresStorePort } from "../postgres-crosschain-store";
import { freshDatabase } from "./support/rollup-chain";

/**
 * A replica's database role reads everything and writes only the agent's two counters. This runs
 * what a replica does against a role holding exactly those grants, so a statement that needs more
 * fails here rather than when the role is put in place.
 *
 *   docker run -d --name pgtest -e POSTGRES_PASSWORD=test -e POSTGRES_DB=explorer \
 *     -p 55432:5432 postgres:17
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/explorer \
 *     npx vitest run server/__tests__/replica-role-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

const ROLE = "explorer_replica_test";
const NOW = Date.UTC(2026, 7, 3, 12);

/** What the replica role is given; nothing else is granted anywhere in this test. */
const GRANTS = `
  GRANT USAGE ON SCHEMA public TO ${ROLE};
  GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${ROLE};
  GRANT INSERT, UPDATE ON agent_budget, agent_budget_bucket TO ${ROLE};
`;

describeDb("a replica under a read-only role", () => {
  let owner: Pool;
  let replicaUrl: string;
  let replica: Pool;

  beforeAll(async () => {
    const url = await freshDatabase(DATABASE_URL!, "explorer_replica_role_test");
    owner = new Pool({ connectionString: url });
    await owner.query(readFileSync("./server/schema.sql", "utf8"));
    await owner.query(`DROP ROLE IF EXISTS ${ROLE}`);
    await owner.query(`CREATE ROLE ${ROLE} LOGIN PASSWORD 'replica'`);
    await owner.query(GRANTS);
    const parsed = new URL(url);
    parsed.username = ROLE;
    parsed.password = "replica";
    replicaUrl = parsed.toString();
    replica = new Pool({ connectionString: replicaUrl });
  });

  afterAll(async () => {
    await replica?.end();
    await owner?.query(`DROP OWNED BY ${ROLE}`);
    await owner?.query(`DROP ROLE ${ROLE}`);
    await owner?.end();
  });

  it("holds a role that can create and change nothing else", async () => {
    await expect(replica.query("CREATE TABLE mine (id INT)")).rejects.toThrow(/permission denied/);
    // The check comes before IF NOT EXISTS, so asking for a table that exists is refused too.
    await expect(
      replica.query("CREATE TABLE IF NOT EXISTS agent_budget (day DATE)"),
    ).rejects.toThrow(/permission denied/);
    await expect(replica.query("DELETE FROM agent_budget")).rejects.toThrow(/permission denied/);
    await expect(
      replica.query("UPDATE crosschain_transfer SET status = 'completed'"),
    ).rejects.toThrow(/permission denied/);
  });

  it("starts the agent's meter and counts with it", async () => {
    const budget = new AgentBudget(replica, 1_000_000);
    await budget.ensureSchema();
    expect(await budget.check(NOW)).toMatchObject({ allowed: true, tokensUsed: 0 });
    // Twice: the first inserts both rows, the second updates them.
    await budget.record(NOW, 100, 20);
    await budget.record(NOW, 100, 20);
    expect(await budget.check(NOW)).toMatchObject({ allowed: true, tokensUsed: 240 });
  });

  it("reads the cross-chain store, which applies no schema", async () => {
    const store = new PostgresStorePort(replicaUrl, { connectionTimeoutMillis: 5_000 });
    try {
      expect((await store.list({ limit: 5 })).items).toEqual([]);
      expect(await store.count()).toBe(0);
      expect(await store.health(["maya"], NOW / 1000)).toHaveLength(1);
    } finally {
      await store.close();
    }
  });
});

describeDb("the agent's meter on a database without its tables", () => {
  it("still creates them for a role that may", async () => {
    const url = await freshDatabase(DATABASE_URL!, "explorer_budget_schema_test");
    const pool = new Pool({ connectionString: url });
    try {
      const budget = new AgentBudget(pool, 1_000_000);
      await budget.ensureSchema();
      await budget.ensureSchema();
      await budget.record(NOW, 1, 1);
      expect((await budget.check(NOW)).tokensUsed).toBe(2);
    } finally {
      await pool.end();
    }
  });
});
