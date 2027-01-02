import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { isWalletServerReport } from "@/domain";
import type { Fault, FaultKind } from "../compare";
import { readWalletServers } from "../report";
import { walletServerReader } from "../routes";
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

  it("has every fault in a block looked at again, though the same kind was confirmed before", async () => {
    await store.save(run(NOW - 7200, [fault("tx-missing")]));
    await store.settle((await store.unconfirmed())[0]!, ["tx-missing"]);
    await store.save(run(NOW - 3600, [{ ...fault("tx-missing"), height: 50 }]));
    expect(await confirmed()).toEqual([["tx-missing"], null]);
  });

  it("writes a whole run or nothing", async () => {
    const broken = run(NOW, []);
    broken.results[1]!.host = "a";
    await expect(store.save(broken)).rejects.toThrow(/duplicate key/);
    expect(await store.lastStartedAt()).toBeNull();
  });

  const HOUR = 3_600;
  const read = async () => {
    const report = await readWalletServers(owner, NOW);
    expect(isWalletServerReport(JSON.parse(JSON.stringify(report)))).toBe(true);
    return { report, a: report.servers[0], b: report.servers[1] };
  };

  it("says nothing before the first run that counts", async () => {
    expect((await read()).report).toMatchObject({ run: null, servers: [] });
    await store.save(run(NOW - HOUR, [], { void: "our_side", results: [], toHash: null }));
    expect((await read()).report.run).toBeNull();
  });

  it("publishes a fault once a later run has seen it, and until then only that it looks again", async () => {
    await store.save(run(NOW - 2 * HOUR, [fault("order"), fault("tx-missing")]));
    expect((await read()).a).toMatchObject({
      state: "checking",
      faultKinds: [],
      faults: [],
      week: { checks: 0, answered: 0, complete: 0, warnings: 0 },
      day: ["checking"],
    });
    await store.settle((await store.unconfirmed())[0]!, ["order"]);
    const { a } = await read();
    expect(a).toMatchObject({ state: "warning", faultKinds: ["order"], day: ["warning"] });
    // The other kind did not repeat: nobody is told of it.
    expect(a!.faults.map((f) => f.kind)).toEqual(["order"]);
    expect(a!.week).toEqual({ checks: 1, answered: 1, complete: 0, warnings: 1 });
  });

  it("calls a fault that did not repeat neither a fault nor complete", async () => {
    await store.save(run(NOW - HOUR, [fault("order")]));
    await store.settle((await store.unconfirmed())[0]!, []);
    expect((await read()).a).toMatchObject({
      state: "no_answer",
      reason: "unsteady",
      faults: [],
      week: { answered: 0, complete: 0, warnings: 0 },
    });
  });

  it("keeps silence apart from faults, and counts only seven days and only runs that count", async () => {
    await store.save(run(NOW - 8 * 86_400, []));
    await store.save(run(NOW - 2 * 86_400, []));
    await store.save(run(NOW - 2 * HOUR, []));
    await store.save(run(NOW - HOUR, [], { void: "our_side", results: [], toHash: null }));
    const { report, a, b } = await read();
    expect(report).toMatchObject({ discardedSince: 1, dayChecks: [NOW - 2 * HOUR] });
    expect(a!.week).toEqual({ checks: 2, answered: 2, complete: 2, warnings: 0 });
    expect(b).toMatchObject({
      state: "no_answer",
      reason: "timeout",
      tip: null,
      blocksBehind: null,
      week: { checks: 2, answered: 0, complete: 0, warnings: 0 },
    });
  });

  it("tells stuck from behind by more than a hundred blocks, and a later tip is not behind", async () => {
    const at = (tip: number, startedAt: number) => {
      const r = run(startedAt, []);
      const first = r.results[0]!;
      first.verdict = { state: "behind", reason: null, faults: [] };
      first.info = { ...first.info!, tip };
      first.nodeTip = 1_000;
      return r;
    };
    await store.save(at(899, NOW - 3 * HOUR));
    await store.save(at(900, NOW - 2 * HOUR));
    expect((await read()).a).toMatchObject({
      state: "behind",
      blocksBehind: 100,
      day: ["stuck", "behind"],
    });
    const ahead = run(NOW - HOUR, []);
    ahead.results[0]!.info!.tip = 113;
    await store.save(ahead);
    expect((await read()).a).toMatchObject({ state: "complete", blocksBehind: 0 });
  });

  it("goes on naming a fault in a block for a day, though newer answers are about other blocks", async () => {
    await store.save(run(NOW - 20 * HOUR, [fault("tx-missing")]));
    await store.settle((await store.unconfirmed())[0]!, ["tx-missing"]);
    await store.save(run(NOW - HOUR, []));
    expect((await read()).a).toMatchObject({
      state: "warning",
      faultKinds: ["tx-missing"],
      faults: [{ height: 10, kind: "tx-missing" }],
      day: ["warning", "complete"],
    });
    // A new one that still waits does not hide it, and is not told.
    await store.save(run(NOW - 60, [{ ...fault("value"), height: 50 }]));
    expect((await read()).a).toMatchObject({ state: "warning", faultKinds: ["tx-missing"] });
    // More than a day before the newest check, it is over.
    await owner.query(
      "UPDATE wallet_check_run SET started_at = started_at - $1 WHERE started_at = $2",
      [5 * HOUR, NOW - 20 * HOUR],
    );
    expect((await read()).a!.faultKinds).toEqual([]);
  });

  it("still says what a warning is about when the newest check is days old", async () => {
    await store.save(run(NOW - 20 * HOUR, [fault("tx-missing"), fault("order")]));
    await store.settle((await store.unconfirmed())[0]!, ["order", "tx-missing"]);
    await owner.query("UPDATE wallet_check_run SET started_at = started_at - $1", [30 * HOUR]);
    const { report, a } = await read();
    expect(a).toMatchObject({ state: "warning", faultKinds: ["order", "tx-missing"], day: [] });
    expect(report.dayChecks).toEqual([]);
  });

  it("drops a habit as soon as the newest answer is without it", async () => {
    await store.save(run(NOW - 2 * HOUR, [fault("order")]));
    await store.settle((await store.unconfirmed())[0]!, ["order"]);
    expect((await read()).a).toMatchObject({ state: "warning", faultKinds: ["order"] });
    await store.save(run(NOW - HOUR, []));
    expect((await read()).a).toMatchObject({ state: "complete", faultKinds: [], faults: [] });
  });

  it("does not count a check that still waits as one without an answer", async () => {
    await store.save(run(NOW - 2 * HOUR, []));
    await store.save(run(NOW - HOUR, [fault("tx-missing")]));
    expect((await read()).a!.week).toEqual({ checks: 1, answered: 1, complete: 1, warnings: 0 });
  });

  it.each([
    ["ECC LightWalletD", "v0.7.0-56-g0d52a21", "lightwalletd", "v0.7.0-56-g0d52a21"],
    ["zidecar/rotkonetworks", "0.4.18", "zidecar", "0.4.18"],
    ["verified and recommended by us", "the best one", null, null],
  ])("says of itself only a name and a version: %s", async (software, version, name, number) => {
    const r = run(NOW - HOUR, []);
    Object.assign(r.results[0]!.info!, { software, version });
    await store.save(r);
    expect((await read()).a).toMatchObject({ software: name, version: number });
  });

  it("has checked nothing where the tables were never made, which is no outage", async () => {
    const bare = new Pool({ connectionString: DATABASE_URL });
    try {
      expect(await walletServerReader(bare).report()).toMatchObject({ run: null, servers: [] });
    } finally {
      await bare.end();
    }
  });
});
