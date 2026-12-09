import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ZIP317_MARGINAL_FEE_ZAT, zip317ConventionalFeeZat } from "@/domain";
import {
  MempoolRecorder,
  PostgresMempoolStore,
  SPAN_GAP_SEC,
  type MempoolRow,
  type RawMempoolEntry,
} from "../mempool-recorder";

/**
 * The recorder's tables against a real Postgres: the upsert never moves a first-seen later and
 * counts a return, censoring sticks, the generated conventional fee is NULL for unknown actions
 * and equals the domain's, the coverage view ends an open span at now only while it is live, and
 * the size of a stored row.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/__tests__/mempool-recorder-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_mempool_recorder_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const T0 = 1_800_000_000;
const id = (n: number) => n.toString(16).padStart(64, "0");

function row(n: number, over: Partial<MempoolRow> = {}): MempoolRow {
  return {
    txid: id(n),
    firstSeen: T0,
    entryHeight: 100,
    firstPolledAt: T0 + 1,
    spanId: 1,
    censoredReason: null,
    sizeBytes: 2_000,
    feeZat: 10_000,
    ...over,
  };
}

interface Stored {
  first_seen: string | null;
  entry_height: number | null;
  first_polled_at: string;
  span_id: number;
  censored_reason: string | null;
  logical_actions: number | null;
  conventional_fee_zat: string | null;
  gone_at: string | null;
  gone_tip_height: number | null;
  gone_exact: boolean | null;
  readded: number;
}

describeDb("mempool recorder tables", () => {
  let pool: Pool;
  let store: PostgresMempoolStore;

  const get = async (n: number): Promise<Stored> =>
    (await pool.query<Stored>("SELECT * FROM mempool_tx WHERE txid = $1", [id(n)])).rows[0]!;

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
    // Applied on every boot: a second application must be a no-op.
    await pool.query(readFileSync("server/schema.sql", "utf8"));
    store = new PostgresMempoolStore(pool);
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE mempool_tx, mempool_watch_span, mempool_tip_seen RESTART IDENTITY");
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("inserts a first sighting and reports its actions as unknown", async () => {
    expect(await store.upsert([row(1), row(2)])).toEqual([id(1), id(2)]);
    expect(await get(1)).toMatchObject({
      first_seen: String(T0),
      censored_reason: null,
      logical_actions: null,
      conventional_fee_zat: null,
      gone_at: null,
      readded: 0,
    });
  });

  it("never states a conventional fee for unknown actions, and prices known ones as the domain does", async () => {
    await store.upsert([row(1), row(2), row(3), row(4)]);
    await store.setActions([
      { txid: id(1), actions: 0 },
      { txid: id(2), actions: 1 },
      { txid: id(3), actions: 6 },
    ]);
    const fees = (
      await pool.query<{ txid: string; conventional_fee_zat: string | null }>(
        "SELECT txid, conventional_fee_zat FROM mempool_tx ORDER BY txid",
      )
    ).rows.map((r) => (r.conventional_fee_zat === null ? null : Number(r.conventional_fee_zat)));
    expect(fees).toEqual([
      zip317ConventionalFeeZat(0),
      zip317ConventionalFeeZat(1),
      zip317ConventionalFeeZat(6),
      null,
    ]);
    // The literal in the generated column is the domain's constant.
    expect(readFileSync("server/schema.sql", "utf8")).toContain(
      `ELSE ${ZIP317_MARGINAL_FEE_ZAT} * GREATEST(2, logical_actions)`,
    );
  });

  it("fills actions only where they are unknown", async () => {
    await store.upsert([row(1)]);
    await store.setActions([{ txid: id(1), actions: 4 }]);
    await store.setActions([{ txid: id(1), actions: 9 }]);
    expect((await get(1)).logical_actions).toBe(4);
    // A re-listing after a restart does not ask for them again.
    expect(await store.upsert([row(1)])).toEqual([]);
  });

  it("keeps the earliest first-seen on a re-admission and counts the return", async () => {
    await store.upsert([row(1, { firstSeen: T0, entryHeight: 100 })]);
    await store.markGone([id(1)], T0 + 30, 101, true);
    expect(await get(1)).toMatchObject({ gone_at: String(T0 + 30), gone_exact: true });
    // A reorg (or an eviction) puts it back with a later time and height.
    await store.upsert([
      row(1, { firstSeen: T0 + 60, entryHeight: 102, firstPolledAt: T0 + 61, spanId: 2 }),
    ]);
    expect(await get(1)).toMatchObject({
      first_seen: String(T0),
      entry_height: 100,
      first_polled_at: String(T0 + 1),
      span_id: 1,
      gone_at: null,
      gone_tip_height: null,
      gone_exact: null,
      readded: 1,
    });
  });

  it("counts no return for a re-listing of a row still held (a restart)", async () => {
    await store.upsert([row(1)]);
    await store.upsert([row(1, { censoredReason: "present-before-watch", spanId: 2 })]);
    expect(await get(1)).toMatchObject({ readded: 0, censored_reason: null, span_id: 1 });
  });

  it("keeps a censored row censored when a time appears later", async () => {
    await store.upsert([row(1, { firstSeen: null, censoredReason: "no-node-time" })]);
    await store.upsert([row(1, { firstSeen: T0 + 5 })]);
    expect(await get(1)).toMatchObject({
      first_seen: String(T0 + 5),
      censored_reason: "no-node-time",
    });
  });

  it("marks the held rows a new span's listing lacks as gone, inexactly", async () => {
    await store.upsert([row(1), row(2), row(3)]);
    await store.markGone([id(3)], T0 + 10, 101, true);
    await store.markUnlistedGone([id(2)], T0 + 100, 105);
    await store.markGone([id(2)], T0 + 110, 106, false);
    expect(await get(1)).toMatchObject({ gone_at: String(T0 + 100), gone_exact: false });
    expect(await get(2)).toMatchObject({ gone_at: String(T0 + 110), gone_exact: false });
    expect(await get(3)).toMatchObject({ gone_at: String(T0 + 10), gone_exact: true });
  });

  it("finds the recent rows without actions, newest first and bounded", async () => {
    await store.upsert([
      row(1, { firstPolledAt: T0 - 100_000 }),
      row(2, { firstPolledAt: T0 + 10 }),
      row(3, { firstPolledAt: T0 + 20 }),
      row(4, { firstPolledAt: T0 + 30 }),
    ]);
    await store.setActions([{ txid: id(3), actions: 2 }]);
    expect(await store.unknownActions(T0, 10)).toEqual([id(4), id(2)]);
    expect(await store.unknownActions(T0, 1)).toEqual([id(4)]);
  });

  it("restarts a span that never completed a pass, closing any other", async () => {
    const first = await store.openSpan(T0);
    await store.heartbeat(first, T0 + 9, 3);
    const failed = await store.openSpan(T0 + 20);
    await store.restartSpan(failed, T0 + 40);
    const { rows } = await pool.query(
      "SELECT id, started_at, last_poll_at, closed_at, polls FROM mempool_watch_span ORDER BY id",
    );
    expect(rows).toEqual([
      {
        id: first,
        started_at: String(T0),
        last_poll_at: String(T0 + 9),
        closed_at: String(T0 + 9),
        polls: 3,
      },
      {
        id: failed,
        started_at: String(T0 + 40),
        last_poll_at: String(T0 + 40),
        closed_at: null,
        polls: 0,
      },
    ]);
  });

  it("keeps the first sighting of a tip", async () => {
    await store.recordTip("aa", 100, T0, 1);
    await store.recordTip("aa", 100, T0 + 50, 2);
    await store.recordTip("bb", 100, T0 + 60, 2);
    const { rows } = await pool.query("SELECT hash, seen_at FROM mempool_tip_seen ORDER BY hash");
    expect(rows).toEqual([
      { hash: "aa", seen_at: String(T0) },
      { hash: "bb", seen_at: String(T0 + 60) },
    ]);
  });

  it("ends a span at now only while it is live, else at its last poll", async () => {
    const nowSec = async () =>
      Number(
        (await pool.query<{ n: string }>("SELECT floor(extract(epoch FROM now()))::bigint AS n"))
          .rows[0]!.n,
      );
    const ended = async () =>
      new Map(
        (
          await pool.query<{ id: number; ended_at: string }>(
            "SELECT id, ended_at FROM mempool_watch_coverage",
          )
        ).rows.map((r) => [r.id, Number(r.ended_at)]),
      );
    const n = await nowSec();
    const live = await store.openSpan(n - 100);
    await store.heartbeat(live, n - 5, 30);
    let at = await ended();
    expect(at.get(live)! - n).toBeGreaterThanOrEqual(0);
    expect(at.get(live)! - (await nowSec())).toBeLessThanOrEqual(0);

    // A process that died with its span open: the span ends at its last poll, not at now.
    await store.heartbeat(live, n - SPAN_GAP_SEC - 1, 31);
    expect((await ended()).get(live)).toBe(n - SPAN_GAP_SEC - 1);

    // The next span closes it at that last poll, and is itself live.
    const next = await store.openSpan(n - 2);
    at = await ended();
    expect(at.get(live)).toBe(n - SPAN_GAP_SEC - 1);
    expect(at.get(next)!).toBeGreaterThanOrEqual(n);
    const closed = await pool.query("SELECT closed_at FROM mempool_watch_span WHERE id = $1", [
      live,
    ]);
    expect(closed.rows[0]).toEqual({ closed_at: String(n - SPAN_GAP_SEC - 1) });

    await store.closeSpan(next);
    expect((await ended()).get(next)).toBe(n - 2);
  });

  it("through the recorder, a reorg re-admission keeps the first time we saw", async () => {
    let clock = T0 * 1000;
    let mempool: Record<string, RawMempoolEntry> = {};
    let tip = { height: 100, hash: "h100" };
    const recorder = new MempoolRecorder({
      rpc: {
        mempool: async () => mempool,
        tip: async () => tip,
        transaction: async () => {
          throw new Error("not needed");
        },
      },
      store,
      network: "mainnet",
      log: () => {},
      now: () => clock,
    });
    await recorder.pass();
    clock += 3_000;
    mempool = { [id(1)]: { time: T0 + 2, height: 100, size: 500, fee: 0.0001 } };
    await recorder.pass();
    clock += 3_000;
    mempool = {};
    tip = { height: 101, hash: "h101" };
    await recorder.pass(); // mined at 101
    clock += 3_000;
    mempool = { [id(1)]: { time: T0 + 8, height: 100, size: 500, fee: 0.0001 } };
    tip = { height: 100, hash: "h100" }; // reorged back
    await recorder.pass();
    expect(await get(1)).toMatchObject({
      first_seen: String(T0 + 2),
      first_polled_at: String(T0 + 3),
      readded: 1,
      gone_at: null,
      censored_reason: null,
    });
    const tips = await pool.query("SELECT hash, seen_at FROM mempool_tip_seen ORDER BY seen_at");
    expect(tips.rows).toEqual([
      { hash: "h100", seen_at: String(T0) },
      { hash: "h101", seen_at: String(T0 + 6) },
    ]);
    const span = await pool.query("SELECT started_at, last_poll_at, polls FROM mempool_watch_span");
    expect(span.rows).toEqual([{ started_at: String(T0), last_poll_at: String(T0 + 9), polls: 4 }]);
  });

  it("stores a row in a few hundred bytes", async () => {
    // Realistic shapes: each row departs (one update) and gets its actions (another).
    const N = 20_000;
    const rows = Array.from({ length: N }, (_, i) =>
      row(i + 1_000_000, { firstSeen: T0 + i * 13, firstPolledAt: T0 + i * 13 + 2 }),
    );
    for (let i = 0; i < N; i += 2_000) await store.upsert(rows.slice(i, i + 2_000));
    for (let i = 0; i < N; i += 2_000) {
      const part = rows.slice(i, i + 2_000);
      await store.setActions(part.map((r) => ({ txid: r.txid, actions: 2 })));
      await store.markGone(
        part.map((r) => r.txid),
        T0 + i * 13 + 40,
        200,
        true,
      );
    }
    await pool.query("VACUUM FULL mempool_tx");
    const { rows: size } = await pool.query<{ bytes: string }>(
      "SELECT pg_total_relation_size('mempool_tx') AS bytes",
    );
    const perRow = Number(size[0]!.bytes) / N;
    expect(perRow).toBeGreaterThan(100);
    // Measured 291 B (heap 191, indexes 100) when written.
    expect(perRow).toBeLessThan(350);
  });
});
