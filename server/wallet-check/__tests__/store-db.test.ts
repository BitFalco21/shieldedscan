import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Fault, FaultKind } from "../compare";
import type { RunRecord } from "../run";
import { WalletCheckStore } from "../store";

/**
 * The two tables on a real Postgres, written with a role that may do nothing else. Skips without
 * TEST_DATABASE_URL.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const NOW = 1_800_000_000;
const NAME = "wallet_check_test";

const fault = (kind: FaultKind): Fault => ({ height: 10, kind, txid: "a" });
const run = (startedAt: number, faults: Fault[], over: Partial<RunRecord> = {}): RunRecord => ({
  startedAt,
  finishedAt: startedAt + 60,
  from: 1,
  to: 100,
  toHash: "ab",
  shieldedTxs: 3,
  void: null,
  results: [
    {
      host: "a",
      verdict: { state: faults.length > 0 ? "warning" : "complete", reason: null, faults },
      tries: 4,
      info: { software: "S", version: "1", chain: "main", tip: 110 },
      firstByteMs: 12,
      unknownFields: ["transaction.20"],
      range: { from: 1, to: 100 },
      nodeTip: 112,
    },
    {
      host: "b",
      verdict: { state: "no_answer", reason: "timeout", faults: [] },
      tries: 4,
      info: null,
      firstByteMs: null,
      unknownFields: [],
      range: null,
      nodeTip: 112,
    },
  ],
  ...over,
});

describe.skipIf(DATABASE_URL === undefined)("the store on a real Postgres", () => {
  let admin: Pool;
  let owner: Pool;
  let writer: Pool;
  let store: WalletCheckStore;
  const url = (user?: string): string => {
    const parsed = new URL(DATABASE_URL!);
    parsed.pathname = `/${NAME}`;
    if (user !== undefined) [parsed.username, parsed.password] = [user, "test"];
    return parsed.href;
  };

  beforeAll(async () => {
    admin = new Pool({ connectionString: DATABASE_URL });
    await admin.query(`DROP DATABASE IF EXISTS ${NAME}`);
    await admin.query(`DROP ROLE IF EXISTS ${NAME}_role`);
    await admin.query(`CREATE DATABASE ${NAME}`);
    await admin.query(`CREATE ROLE ${NAME}_role LOGIN PASSWORD 'test'`);
    owner = new Pool({ connectionString: url() });
    await owner.query(readFileSync("server/schema-wallet-check.sql", "utf8"));
    await owner.query("CREATE TABLE something_else (x INT)");
    await owner.query(
      `GRANT SELECT, INSERT ON wallet_check_run, wallet_check_result TO ${NAME}_role;
       GRANT UPDATE (confirmed_kinds) ON wallet_check_result TO ${NAME}_role`,
    );
    writer = new Pool({ connectionString: url(`${NAME}_role`) });
    store = new WalletCheckStore(writer, () => NOW);
  });
  afterAll(async () => {
    await writer.end();
    await owner.end();
    await admin.query(`DROP DATABASE ${NAME}`);
    await admin.query(`DROP ROLE ${NAME}_role`);
    await admin.end();
  });
  beforeEach(() => owner.query("TRUNCATE wallet_check_run CASCADE"));

  const confirmed = async () =>
    (
      await owner.query<{ confirmed_kinds: string[] | null }>(
        "SELECT confirmed_kinds FROM wallet_check_result WHERE host = 'a' ORDER BY run_id",
      )
    ).rows.map((r) => r.confirmed_kinds);

  it("may not touch anything else, nor rewrite what it found", async () => {
    await store.save(run(NOW, []));
    for (const sql of [
      "SELECT * FROM something_else",
      "CREATE TABLE mine (x INT)",
      "DELETE FROM wallet_check_run",
      "UPDATE wallet_check_result SET state = 'complete'",
    ])
      await expect(writer.query(sql), sql).rejects.toThrow(/permission denied/);
  });

  it("goes on, for each server, after the last block it was held against", async () => {
    expect(await store.lastCheckedHeights()).toEqual(new Map());
    expect(await store.lastStartedAt()).toBeNull();
    await store.save(run(NOW - 7200, []));
    await store.save(run(NOW - 3600, [], { to: 200, void: "our_side", results: [], toHash: null }));
    // `b` never answered, and the void run took nobody further.
    expect(await store.lastCheckedHeights()).toEqual(new Map([["a", 100]]));
    expect(await store.lastStartedAt()).toBe(NOW - 3600);
  });

  it("holds a warning back until its kinds were seen again, then knows them", async () => {
    await store.save(run(NOW - 7200, [fault("order")]));
    const [open, ...others] = await store.unconfirmed();
    expect(others).toEqual([]);
    expect(open).toMatchObject({ host: "a", faults: [fault("order")] });
    await store.settle(open!, ["order"]);
    expect(await store.unconfirmed()).toEqual([]);
    await store.save(run(NOW - 3600, [fault("order")]));
    await store.save(run(NOW - 1800, [fault("order"), fault("tx-missing")]));
    // The known kind needs no second look; with a new one beside it, both wait.
    expect(await confirmed()).toEqual([["order"], ["order"], null]);
  });

  it("does not know a kind that did not repeat, nor one of another server or day", async () => {
    await store.save(run(NOW - 7200, [fault("order")]));
    await store.settle((await store.unconfirmed())[0]!, []);
    await store.save(run(NOW - 3600, [fault("order")]));
    expect(await confirmed()).toEqual([[], null]);
    await store.settle((await store.unconfirmed())[0]!, ["order"]);
    await store.save(run(NOW + 86_400, [fault("order")]));
    expect((await confirmed()).at(-1)).toBeNull();
  });

  it("writes a whole run or nothing", async () => {
    const broken = run(NOW, []);
    broken.results[1]!.host = "a";
    await expect(store.save(broken)).rejects.toThrow(/duplicate key/);
    expect(await store.lastStartedAt()).toBeNull();
  });
});
