import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CAPTURED_TXS,
  capturedActions,
  indexedShape,
  type CapturedTx,
} from "@/domain/__fixtures__/tx-layout";
import { nonTransparentBytes, zip317ConventionalFeeZat, zip317FromIndex } from "@/domain";
import type { RpcTransaction } from "@/data/chain/rpc-types";
import { IngestionBehindError, type Pacer } from "../job-pacer";
import { NodeRpcError } from "../node-rpc";
import {
  FEE_CONVENTION_DAY_SQL,
  FeeConventionTracker,
  computeFeeConventionDay,
  dayComplete,
  feeConventionDaysToCompute,
  fetchPendingBytes,
  loadFeeConvention,
  otherChainPassBusy,
  retryFailedBytes,
  type FeeConventionRpc,
} from "../fee-convention";

/**
 * The fee-convention day against a real Postgres, seeded with the captured mainnet transactions
 * (every version, both eras, Sprout BCTV14 and Groth16, Sapling, Orchard, Ironwood before and after
 * NU7, OP_RETURN deposits, the 13,538-input transaction) through the same columns the follower
 * writes, plus the synthetic shapes no capture has: pre-Overwinter transactions numbered 3 and 4,
 * a missing io row, a coinbase and a mempool row. Run in a non-UTC session time zone.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/__tests__/fee-convention-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_fee_convention_test";

function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

const DAY = Date.parse("2026-11-20T00:00:00Z") / 1000;
const DAY2 = DAY + 86_400;
const hashOf = (height: number) => height.toString(16).padStart(64, "0");

const pacer = (): Pacer => ({
  preflight: async () => {},
  afterUnit: async () => "continue",
  stats: { sleptMs: 0, stallSamples: 0, maxBlocksBehind: 0 },
});

interface Seed {
  txid: string;
  height: number;
  ts: number;
  version: number;
  size: number;
  fee: number | null;
  kind: "transparent" | "mixed" | "shielded" | "coinbase";
  direction?: string | null;
  inputs: number;
  outputs: Record<string, number>;
  js?: number;
  ss?: number;
  so?: number;
  oa?: number;
  ia?: number;
  mempool?: boolean;
}

function kindOf(t: CapturedTx): Seed["kind"] {
  const shape = indexedShape(t);
  const transparent =
    shape.transparentInputs + shape.outputsP2pkh + shape.outputsP2sh + shape.outputsOther;
  const shielded =
    t.sproutJoinSplits + t.saplingSpends + t.saplingOutputs + t.orchardActions + t.ironwoodActions;
  if (shielded === 0) return "transparent";
  return transparent === 0 ? "shielded" : "mixed";
}

function seedOf(t: CapturedTx, ts = DAY + 60): Seed {
  const outputs: Record<string, number> = {};
  for (const [type, h] of Object.entries(t.outputScriptBytes)) {
    outputs[type] = Object.values(h).reduce((s, n) => s + n, 0);
  }
  const kind = kindOf(t);
  const inputs = Object.values(t.inputScriptSigBytes).reduce((s, n) => s + n, 0);
  return {
    txid: t.txid,
    height: t.height,
    ts,
    version: t.version,
    size: t.size,
    fee: zip317ConventionalFeeZat(capturedActions(t)),
    kind,
    direction: kind === "mixed" ? (inputs > 0 ? "shielding" : "unshielding") : null,
    inputs,
    outputs,
    js: t.sproutJoinSplits,
    ss: t.saplingSpends,
    so: t.saplingOutputs,
    oa: t.orchardActions,
    ia: t.ironwoodActions,
  };
}

/** The node's verbose body for a captured transaction, scripts as zero bytes of their length. */
function bodyOf(t: CapturedTx, blockhash: string): RpcTransaction & { blockhash: string } {
  const vin = Object.entries(t.inputScriptSigBytes).flatMap(([len, n]) =>
    Array.from({ length: n }, () => ({
      sequence: 0,
      scriptSig: { hex: "00".repeat(Number(len)) },
    })),
  );
  const vout = Object.entries(t.outputScriptBytes).flatMap(([type, h]) =>
    Object.entries(h).flatMap(([len, n]) =>
      Array.from({ length: n }, (_, i) => ({
        n: i,
        valueZat: 0,
        scriptPubKey: { type, hex: "00".repeat(Number(len)) },
      })),
    ),
  );
  return {
    txid: t.txid,
    size: t.size,
    version: t.version,
    locktime: 0,
    expiryheight: 0,
    vin,
    vout,
    vjoinsplit: Array.from({ length: t.sproutJoinSplits }, () => ({}) as never),
    vShieldedSpend: Array.from({ length: t.saplingSpends }),
    vShieldedOutput: Array.from({ length: t.saplingOutputs }),
    valueBalanceZat: 0,
    orchard: { actions: Array.from({ length: t.orchardActions }), valueBalanceZat: 0 },
    ironwood: { actions: Array.from({ length: t.ironwoodActions }), valueBalanceZat: 0 },
    blockhash,
  };
}

function fakeNode(over: Partial<Record<string, (t: CapturedTx) => never | RpcTransaction>> = {}) {
  const byTxid = new Map(CAPTURED_TXS.map((t) => [t.txid, t]));
  const calls: string[] = [];
  const rpc: FeeConventionRpc = {
    transaction: async (txid) => {
      calls.push(txid);
      const t = byTxid.get(txid);
      if (t === undefined) throw new NodeRpcError("getrawtransaction", "-5 No such tx", -5);
      const o = over[txid];
      return (o ? o(t) : bodyOf(t, hashOf(t.height))) as RpcTransaction & { blockhash?: string };
    },
  };
  return { rpc, calls };
}

describeDb("fee convention day", () => {
  let pool: Pool;

  async function add(...seeds: Seed[]): Promise<void> {
    for (const s of seeds) {
      await pool.query(
        `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
         VALUES ($1, $2, $3, $4, 1000, 1) ON CONFLICT (height) DO NOTHING`,
        [s.height, hashOf(s.height), hashOf(s.height - 1), s.ts],
      );
      await pool.query(
        `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, direction, size_bytes,
                         version, fee_zat, sprout_joinsplits, sapling_spends, sapling_outputs,
                         sapling_value_balance_zat, orchard_actions, orchard_value_balance_zat,
                         ironwood_actions, ironwood_value_balance_zat)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          s.txid,
          s.mempool ? null : s.height,
          s.ts,
          s.kind === "coinbase",
          s.kind,
          s.direction ?? null,
          s.size,
          s.version,
          s.fee,
          s.js || null,
          ...(s.ss || s.so ? [s.ss, s.so, 0] : [null, null, null]),
          ...(s.oa ? [s.oa, 0] : [null, null]),
          ...(s.ia ? [s.ia, 0] : [null, null]),
        ],
      );
      const types = [
        ...Array.from({ length: s.inputs }, () => ["in", "pubkeyhash"]),
        ...Object.entries(s.outputs).flatMap(([type, n]) =>
          Array.from({ length: n }, () => ["out", type]),
        ),
      ];
      const ordinals = types.map((_, i) => (i < s.inputs ? i : i - s.inputs));
      await pool.query(
        `INSERT INTO tx_transparent_io (txid, io, ordinal, script_type)
         SELECT $1, * FROM unnest($2::text[], $3::int[], $4::text[])`,
        [s.txid, types.map((t) => t[0]), ordinals, types.map((t) => t[1])],
      );
    }
  }

  async function cells(day = "2026-11-20") {
    const { rows } = await pool.query<{
      kind: string;
      direction: string;
      bucket: string;
      txs: number;
    }>(
      `SELECT kind, direction, bucket, txs FROM fee_convention_daily
        WHERE day = $1::date ORDER BY kind, direction, bucket`,
      [day],
    );
    return rows;
  }
  const total = (rows: { bucket: string; txs: number }[], bucket?: string) =>
    rows.filter((r) => bucket === undefined || r.bucket === bucket).reduce((s, r) => s + r.txs, 0);

  const compute = (d = DAY, nextUpgradeHeight: number | null = null) =>
    computeFeeConventionDay(pool, d, { network: "mainnet", nextUpgradeHeight, nowSec: d + 86_400 });

  beforeAll(async () => {
    const admin = new Pool({ connectionString: withDatabase(DATABASE_URL!, "postgres"), max: 1 });
    try {
      await admin.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${TEST_DB}`);
    } finally {
      await admin.end();
    }
    // A session zone that is not UTC: a day edge read in local time would file rows a day off.
    pool = new Pool({
      connectionString: withDatabase(DATABASE_URL!, TEST_DB),
      options: "-c TimeZone=Pacific/Honolulu",
    });
    await pool.query(readFileSync("server/schema-chain.sql", "utf8"));
    await pool.query(readFileSync("server/schema.sql", "utf8"));
  });

  beforeEach(async () => {
    await pool.query(
      `TRUNCATE fee_convention_daily, fee_convention_day_extreme, fee_convention_day_state,
                fee_convention_tx_bytes, mempool_tx, tx_transparent_io, tx, block CASCADE`,
    );
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("measures every captured transaction exactly, fetching the node's bytes where it must", async () => {
    await add(...CAPTURED_TXS.map((t) => seedOf(t)));
    const first = await compute();
    const ranges = CAPTURED_TXS.filter((t) => zip317FromIndex(indexedShape(t)).kind === "range");
    expect(ranges.length).toBeGreaterThan(0);
    expect(first.state).toMatchObject({
      txs: CAPTURED_TXS.length,
      inconsistent: 0,
      unmodelled: 0,
      pendingBytes: ranges.length,
    });
    expect(total(await cells(), "unmeasured")).toBe(ranges.length);
    expect(total(await cells(), "at-5000")).toBe(CAPTURED_TXS.length - ranges.length);

    const node = fakeNode();
    const touched = await fetchPendingBytes(pool, node.rpc, {
      limit: 100,
      nowSec: DAY2,
      log: () => {},
    });
    expect([...touched]).toEqual([DAY]);
    expect(node.calls.sort()).toEqual(ranges.map((t) => t.txid).sort());
    const second = await compute();
    expect(second.state.pendingBytes).toBe(0);
    const rows = await cells();
    expect(total(rows)).toBe(CAPTURED_TXS.length);
    expect(total(rows, "at-5000")).toBe(CAPTURED_TXS.length);
    // A bytes row is fetched once: the next pass asks the node for nothing.
    const again = fakeNode();
    await fetchPendingBytes(pool, again.rpc, { limit: 100, nowSec: DAY2, log: () => {} });
    expect(again.calls).toEqual([]);
  });

  it("buckets fees against 400, 1,000 and 5,000 per action, and leaves out coinbase and mempool", async () => {
    const t = CAPTURED_TXS.find(
      (x) => zip317FromIndex(indexedShape(x)).kind === "exact" && kindOf(x) === "transparent",
    )!;
    const p = Math.max(2, capturedActions(t));
    const base = seedOf(t);
    await add(
      { ...base, txid: "a".repeat(64), fee: 0 },
      { ...base, txid: "b".repeat(64), fee: 400 * p - 1 },
      { ...base, txid: "c".repeat(64), fee: 1000 * p },
      { ...base, txid: "d".repeat(64), fee: 5000 * p + 7 },
      { ...base, txid: "e".repeat(64), fee: null },
      { ...base, txid: "f".repeat(64), kind: "coinbase" },
      { ...base, txid: "1".repeat(64), mempool: true },
    );
    await compute();
    const rows = await cells();
    expect(Object.fromEntries(rows.map((r) => [r.bucket, r.txs]))).toEqual({
      zero: 1,
      "below-400": 1,
      "at-1000": 1,
      "above-5000": 1,
      unmeasured: 1,
    });
    const { rows: ext } = await pool.query(
      "SELECT max_excess_zat::int AS e, txid, count FROM fee_convention_day_extreme",
    );
    expect(ext).toEqual([{ e: 7, txid: "d".repeat(64), count: 1 }]);
  });

  it("lays out pre-Overwinter transactions numbered 3 and 4 as v2", async () => {
    const v2 = CAPTURED_TXS.find((x) => x.version === 2 && x.sproutJoinSplits > 0)!;
    const base = seedOf(v2);
    await add(
      { ...base, txid: "3".repeat(64), version: 3 },
      { ...base, txid: "4".repeat(64), version: 4, height: v2.height + 1 },
    );
    const r = await compute();
    expect(r.state).toMatchObject({ inconsistent: 0, unmodelled: 0 });
    expect(total(await cells(), "at-5000")).toBe(2);
  });

  it("makes a whole (day, version) cell unmeasured when one transaction in it is inconsistent", async () => {
    const v5 = CAPTURED_TXS.filter(
      (x) => x.version === 5 && zip317FromIndex(indexedShape(x)).kind === "exact",
    );
    const v4 = CAPTURED_TXS.filter(
      (x) => x.version === 4 && zip317FromIndex(indexedShape(x)).kind === "exact",
    );
    const broken = v5.find(
      (x) => indexedShape(x).transparentInputs === 0 && indexedShape(x).outputsP2pkh > 0,
    )!;
    // One output row missing from the index: the residual no longer adds up.
    const missingRow = {
      ...seedOf(broken),
      outputs: { pubkeyhash: indexedShape(broken).outputsP2pkh - 1 },
    };
    await add(
      missingRow,
      ...v5.filter((x) => x !== broken).map((x) => seedOf(x)),
      ...v4.map((x) => seedOf(x)),
    );
    const r = await compute();
    expect(r.state.inconsistent).toBe(1);
    expect(r.state.inconsistentVersions).toEqual([5]);
    const rows = await cells();
    expect(total(rows, "unmeasured")).toBe(v5.length);
    expect(total(rows, "at-5000")).toBe(v4.length);
    const { rows: st } = await pool.query(
      "SELECT inconsistent_versions FROM fee_convention_day_state",
    );
    expect(st[0].inconsistent_versions).toEqual([5]);
  });

  it("an overwintered transaction laid out as v2 is inconsistent, never measured", async () => {
    // No inputs, P2PKH outputs: the residual must equal the outputs exactly, so 8 bytes off shows.
    const v2 = CAPTURED_TXS.find((x) => {
      const sh = indexedShape(x);
      return (
        x.version === 2 &&
        x.sproutJoinSplits > 0 &&
        sh.transparentInputs === 0 &&
        sh.outputsOther === 0 &&
        sh.outputsP2pkh > 0
      );
    })!;
    await add({ ...seedOf(v2), txid: "9".repeat(64), version: 3, height: 400_000 });
    const r = await compute();
    expect(r.state.inconsistent + r.state.unmodelled).toBe(1);
    expect(total(await cells(), "unmeasured")).toBe(1);
  });

  it("is unmeasured at or past an upgrade newer than the last one verified", async () => {
    const post = CAPTURED_TXS.filter((x) => x.height >= 3_600_000);
    const pre = CAPTURED_TXS.filter((x) => x.height >= 3_428_143 && x.height < 3_600_000);
    await add(...post.map((x) => seedOf(x)), ...pre.map((x) => seedOf(x)));
    const r = await compute(DAY, 3_600_000);
    expect(r.state.unmodelled).toBe(post.length);
    const rows = await cells();
    const preRanges = pre.filter((x) => zip317FromIndex(indexedShape(x)).kind === "range").length;
    expect(total(rows, "unmeasured")).toBe(post.length + preRanges);
  });

  it("holds the derived counts to the mempool recorder's, and an alert makes the day unmeasured", async () => {
    const exact = CAPTURED_TXS.filter(
      (x) => zip317FromIndex(indexedShape(x)).kind === "exact",
    ).slice(0, 5);
    await add(...exact.map((x) => seedOf(x)));
    const recorder = (txid: string, actions: number, extraBytes = 0) =>
      pool.query(
        `INSERT INTO mempool_tx (txid, first_polled_at, span_id, logical_actions, size_bytes)
         SELECT $1, 1, 1, $2, size_bytes + $3::int FROM tx WHERE txid = $1`,
        [txid, actions, extraBytes],
      );
    await recorder(exact[0]!.txid, capturedActions(exact[0]!));
    let r = await compute();
    expect(r.state).toMatchObject({ crossChecked: 1, crossCheckMismatches: 0 });
    expect(total(await cells(), "at-5000")).toBe(5);

    // Another copy of the same txid, of another size, is not the mined one and compares with nothing.
    await recorder(exact[2]!.txid, capturedActions(exact[2]!) + 1, 7);
    r = await compute();
    expect(r.state).toMatchObject({ crossChecked: 1, crossCheckMismatches: 0 });

    await recorder(exact[1]!.txid, capturedActions(exact[1]!) + 1);
    r = await compute();
    expect(r.state).toMatchObject({ crossChecked: 2, crossCheckMismatches: 1 });
    expect(r.mismatches[0]!.txid).toBe(exact[1]!.txid);
    expect(total(await cells(), "unmeasured")).toBe(5);
  });

  it("a node body that disagrees with the residual, or names a template on another length, poisons its cell", async () => {
    const ranges = CAPTURED_TXS.filter((t) => zip317FromIndex(indexedShape(t)).kind === "range");
    const target = ranges[0]!;
    const sameVersion = CAPTURED_TXS.filter(
      (x) =>
        x.version === target.version &&
        x !== target &&
        zip317FromIndex(indexedShape(x)).kind === "exact",
    );
    await add(seedOf(target), ...sameVersion.map((x) => seedOf(x)));
    await compute();
    const logs: string[] = [];
    const node = fakeNode({
      [target.txid]: (t) => {
        const b = bodyOf(t, hashOf(t.height));
        const p2pkh = b.vout.find((o) => o.scriptPubKey.type === "pubkeyhash")!;
        p2pkh.scriptPubKey.hex = "00".repeat(26);
        // One byte off another output: the total still equals the residual, so only the
        // template-length rule can see it.
        const other = b.vout.find(
          (o) => o.scriptPubKey.type !== "pubkeyhash" && o.scriptPubKey.type !== "scripthash",
        )!;
        other.scriptPubKey.hex = other.scriptPubKey.hex!.slice(2);
        return b as never;
      },
    });
    await fetchPendingBytes(pool, node.rpc, { limit: 10, nowSec: DAY2, log: (m) => logs.push(m) });
    expect(logs.join()).toMatch(/ALERT/);
    const r = await compute();
    expect(r.state.inconsistentVersions).toEqual([target.version]);
    expect(total(await cells(), "unmeasured")).toBe(sameVersion.length + 1);
  });

  it("deletes a pending row the node no longer knows, and requeues one re-mined in another block", async () => {
    const target = CAPTURED_TXS.find((t) => zip317FromIndex(indexedShape(t)).kind === "range")!;
    await add({ ...seedOf(target), txid: "e".repeat(64) });
    await compute();
    const node = fakeNode();
    await fetchPendingBytes(pool, node.rpc, { limit: 10, nowSec: DAY2, log: () => {} });
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM fee_convention_tx_bytes");
    expect(rows[0].n).toBe(0);
    // The next recompute queues it again; a block-hash change requeues a fetched row too.
    await compute();
    await pool.query(
      "UPDATE fee_convention_tx_bytes SET status = 'fetched', input_bytes = 1, output_bytes = 1",
    );
    await pool.query("UPDATE block SET hash = $1 WHERE height = $2", [
      "ff".repeat(32),
      target.height,
    ]);
    const r = await compute();
    expect(r.state.pendingBytes).toBe(1);
    const { rows: q } = await pool.query("SELECT status, block_hash FROM fee_convention_tx_bytes");
    expect(q).toEqual([{ status: "pending", block_hash: "ff".repeat(32) }]);
  });

  it("files a day by UTC whatever the session zone", async () => {
    const t = CAPTURED_TXS.find((x) => zip317FromIndex(indexedShape(x)).kind === "exact")!;
    await add(
      { ...seedOf(t), ts: DAY2 - 1 },
      { ...seedOf(t), txid: "7".repeat(64), height: t.height + 1, ts: DAY2 },
    );
    await compute(DAY);
    await compute(DAY2);
    expect(total(await cells("2026-11-20"))).toBe(1);
    expect(total(await cells("2026-11-21"))).toBe(1);
  });

  it("runs the history only inside the nightly window, newest first, and keeps the newest days at any hour", async () => {
    const t = CAPTURED_TXS.find((x) => zip317FromIndex(indexedShape(x)).kind === "exact")!;
    const days = [0, 1, 2, 3, 4, 5].map((i) => DAY + i * 86_400);
    await add(
      ...days.map((d, i) => ({
        ...seedOf(t),
        txid: String(i).repeat(64),
        height: 3_000_000 + i,
        ts: d + 60,
      })),
    );
    const tracker = (hourUtc: number, enabled = true) =>
      new FeeConventionTracker({
        pool,
        network: "mainnet",
        rpc: fakeNode().rpc,
        upgrades: async () => [{ activationHeight: 3_543_405 }],
        pacer,
        log: () => {},
        busy: async () => null,
        backfillEnabled: enabled,
        now: () => (days[5]! + hourUtc * 3600) * 1000,
      });
    const noon = await tracker(12).refresh();
    expect(noon).toEqual({ computed: 3, backfilled: 0, aborted: false });
    const off = await tracker(23, false).refresh();
    expect(off.backfilled).toBe(0);
    const night = await tracker(23).refresh();
    expect(night).toMatchObject({ computed: 3, backfilled: 3 });
    const loaded = await loadFeeConvention(pool);
    expect(loaded.states.map((s) => s.day)).toEqual(days);
  });

  it("refuses to compute without the node's upgrade list", async () => {
    const tracker = new FeeConventionTracker({
      pool,
      network: "mainnet",
      rpc: fakeNode().rpc,
      upgrades: async () => [],
      pacer,
      log: () => {},
    });
    await add(seedOf(CAPTURED_TXS[0]!));
    await expect(tracker.refresh()).rejects.toThrow(/upgrades/);
  });

  /** A pacer whose every unit takes `stepMs` of the test's clock. */
  const steppingPacer = (clock: { ms: number }, stepMs: number) => (): Pacer => ({
    preflight: async () => {},
    afterUnit: async () => {
      clock.ms += stepMs;
      return "continue";
    },
    stats: { sleptMs: 0, stallSamples: 0, maxBlocksBehind: 0 },
  });

  /** One exact transaction on each of `n` days from DAY, the newest last. */
  async function dailyTxs(n: number): Promise<number[]> {
    const t = CAPTURED_TXS.find((x) => zip317FromIndex(indexedShape(x)).kind === "exact")!;
    const days = Array.from({ length: n }, (_, i) => DAY + i * 86_400);
    await add(
      ...days.map((d, i) => ({
        ...seedOf(t),
        txid: (i + 10).toString(16).repeat(64).slice(0, 64),
        height: 3_000_000 + i,
        ts: d + 60,
      })),
    );
    return days;
  }

  const stateOf = async (d: number) =>
    (await loadFeeConvention(pool)).states.find((s) => s.day === d);

  it("recomputes the newest days between history days, so a night crossing midnight is whole", async () => {
    const days = await dailyTxs(8);
    const today = days[7]!;
    // 23:50 on the newest day; each history day takes eleven minutes of the clock.
    const clock = { ms: (today + 23 * 3600 + 50 * 60) * 1000 };
    const tracker = new FeeConventionTracker({
      pool,
      network: "mainnet",
      rpc: fakeNode().rpc,
      upgrades: async () => [{ activationHeight: 3_543_405 }],
      pacer: steppingPacer(clock, 11 * 60 * 1000),
      log: () => {},
      backfillEnabled: true,
      now: () => clock.ms,
    });
    const r = await tracker.refresh();
    expect(r.backfilled).toBe(5);
    const { rows } = await pool.query<{ computed_at: string }>(
      "SELECT computed_at::text FROM fee_convention_day_state WHERE day = (to_timestamp($1) AT TIME ZONE 'UTC')::date",
      [today],
    );
    // Last computed after midnight: the whole day, not the day as it stood at 23:50.
    expect(Number(rows[0]!.computed_at)).toBeGreaterThanOrEqual(today + 86_400);
  });

  it("picks up the UTC day that begins during a night-long pass", async () => {
    const days = await dailyTxs(8);
    // 23:50 on days[6]; days[7]'s block is stamped a minute past its midnight.
    const clock = { ms: (days[6]! + 23 * 3600 + 50 * 60) * 1000 };
    const tracker = new FeeConventionTracker({
      pool,
      network: "mainnet",
      rpc: fakeNode().rpc,
      upgrades: async () => [{ activationHeight: 3_543_405 }],
      pacer: steppingPacer(clock, 15 * 60 * 1000),
      log: () => {},
      backfillEnabled: true,
      now: () => clock.ms,
    });
    await tracker.refresh();
    expect((await loadFeeConvention(pool)).states.map((s) => s.day)).toContain(days[7]);
  });

  it("puts a past day computed before it ended back in the backlog", async () => {
    const days = await dailyTxs(5);
    await computeFeeConventionDay(pool, days[0]!, {
      network: "mainnet",
      nextUpgradeHeight: null,
      nowSec: days[0]! + 3_600,
    });
    await computeFeeConventionDay(pool, days[1]!, {
      network: "mainnet",
      nextUpgradeHeight: null,
      nowSec: days[1]! + 86_400 + 60,
    });
    const { backlog } = await feeConventionDaysToCompute(pool, days[0]!, days[4]!);
    expect(backlog).toEqual([days[0]]);
    const loaded = await loadFeeConvention(pool);
    expect(dayComplete(loaded.states.find((s) => s.day === days[0])!)).toBe(false);
  });

  it("logs a day that fails, moves on, and backs off before trying it again", async () => {
    const days = await dailyTxs(8);
    const bad = days[2]!;
    // A pool whose day read for `bad` fails like a statement timeout.
    const failing = new Proxy(pool, {
      get(target, prop) {
        if (prop === "connect") {
          return async () => {
            const client = await target.connect();
            return new Proxy(client, {
              get(c, p) {
                if (p === "query") {
                  return (sql: unknown, params?: unknown[]) =>
                    sql === FEE_CONVENTION_DAY_SQL && params?.[0] === bad
                      ? Promise.reject(new Error("canceling statement due to statement timeout"))
                      : c.query(sql as string, params);
                }
                const v = Reflect.get(c, p) as unknown;
                return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(c) : v;
              },
            });
          };
        }
        const v = Reflect.get(target, prop) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const logs: string[] = [];
    const clock = { ms: (days[7]! + 22 * 3600) * 1000 };
    const tracker = new FeeConventionTracker({
      pool: failing,
      network: "mainnet",
      rpc: fakeNode().rpc,
      upgrades: async () => [{ activationHeight: 3_543_405 }],
      pacer,
      log: (m) => logs.push(m),
      backfillEnabled: true,
      now: () => clock.ms,
    });
    const first = await tracker.refresh();
    expect(first.backfilled).toBe(4);
    expect(tracker.failedDays()).toEqual([bad]);
    expect((await loadFeeConvention(pool)).states.map((s) => s.day)).not.toContain(bad);
    expect(logs.filter((m) => m.includes("failed")).length).toBe(1);
    // Within the backoff, the next pass does not read the failed day again.
    clock.ms += 10 * 60 * 1000;
    await tracker.refresh();
    expect(logs.filter((m) => m.includes("failed")).length).toBe(1);
  });

  it("puts node-bytes rows that failed a day ago back in the queue", async () => {
    await pool.query(
      `INSERT INTO fee_convention_tx_bytes (txid, block_hash, day, residual_bytes, status, attempts, updated_at)
       VALUES ($1, 'h', '2026-11-20', 100, 'failed', 5, $3), ($2, 'h', '2026-11-20', 100, 'failed', 5, $4)`,
      ["a".repeat(64), "b".repeat(64), DAY2 - 86_400 - 1, DAY2 - 60],
    );
    expect(await retryFailedBytes(pool, DAY2)).toBe(1);
    const { rows } = await pool.query<{ txid: string; status: string; attempts: number }>(
      "SELECT txid, status, attempts FROM fee_convention_tx_bytes ORDER BY txid",
    );
    expect(rows).toEqual([
      { txid: "a".repeat(64), status: "pending", attempts: 0 },
      { txid: "b".repeat(64), status: "failed", attempts: 5 },
    ]);
  });

  it("counts a measured transaction with no fee, so coverage can name it", async () => {
    const t = CAPTURED_TXS.find((x) => zip317FromIndex(indexedShape(x)).kind === "exact")!;
    await add({ ...seedOf(t), fee: null });
    const r = await compute();
    expect(r.state.noFee).toBe(1);
    expect(total(await cells(), "unmeasured")).toBe(1);
    expect((await stateOf(DAY))!.noFee).toBe(1);
  });

  it("waits on the reserves', label flows' and coin age's passes, and names the one it waits on", async () => {
    await pool.query(
      `TRUNCATE address_tx_count_state, address_tx_count_log_state, address_balance_daily_state,
                label_flow_state, coin_age_state`,
    );
    const days = await dailyTxs(3);
    const now = days[2]! + 3_600;
    const tip = 3_000_002;
    await pool.query(
      "INSERT INTO address_tx_count_state (applied_height, updated_at) VALUES ($1, 0)",
      [tip],
    );
    // Neither first pass has begun.
    expect(await otherChainPassBusy(pool, now)).toBe("the exchange reserves' first pass");
    await pool.query(
      `INSERT INTO address_balance_daily_state (address, through_height, balance_zat, updated_at)
       VALUES ('t1a', $1, 0, 0)`,
      [tip - 20_000],
    );
    expect(await otherChainPassBusy(pool, now)).toBe("the exchange reserves' first pass");
    await pool.query("UPDATE address_balance_daily_state SET through_height = $1", [tip - 500]);
    expect(await otherChainPassBusy(pool, now)).toBe("the label flows' first pass");
    await pool.query(
      "INSERT INTO label_flow_state (address, through_height, updated_at) VALUES ('t1a', $1, 0)",
      [tip],
    );
    // No coin-age state is a matrix never seeded, not a pass.
    expect(await otherChainPassBusy(pool, now)).toBeNull();
    await pool.query("INSERT INTO coin_age_state (applied_height, updated_at) VALUES ($1, 0)", [
      tip - 50_000,
    ]);
    expect(await otherChainPassBusy(pool, now)).toBe("coin age catching up");

    const logs: string[] = [];
    const tracker = new FeeConventionTracker({
      pool,
      network: "mainnet",
      rpc: fakeNode().rpc,
      upgrades: async () => [{ activationHeight: 3_543_405 }],
      pacer,
      log: (m) => logs.push(m),
      // The real check reads the transparent backfill first, which the old day below would trip.
      busy: async () => "coin age catching up",
      backfillEnabled: true,
      now: () => (days[2]! + 22 * 3600) * 1000,
    });
    // Give it a history day to wait on.
    await add({
      ...seedOf(CAPTURED_TXS.find((x) => zip317FromIndex(indexedShape(x)).kind === "exact")!),
      txid: "e".repeat(64),
      height: 2_999_000,
      ts: DAY - 5 * 86_400,
    });
    await tracker.refresh();
    await tracker.refresh();
    const waits = logs.filter((m) => m.includes("waits"));
    expect(waits).toEqual([
      "fee convention: history waits tonight while coin age catching up runs",
    ]);
  });

  it("does not keep current while ingestion is behind", async () => {
    await dailyTxs(2);
    const tracker = new FeeConventionTracker({
      pool,
      network: "mainnet",
      rpc: fakeNode().rpc,
      upgrades: async () => [{ activationHeight: 3_543_405 }],
      pacer: () => ({
        preflight: async () => {
          throw new IngestionBehindError(9);
        },
        afterUnit: async () => "continue",
        stats: { sleptMs: 0, stallSamples: 0, maxBlocksBehind: 0 },
      }),
      log: () => {},
      now: () => (DAY2 + 3_600) * 1000,
    });
    expect(await tracker.refresh()).toEqual({ computed: 0, backfilled: 0, aborted: true });
    expect((await loadFeeConvention(pool)).states).toEqual([]);
  });

  it("the captured layouts are all modelled (a fixture on an unknown version would fail here)", () => {
    for (const t of CAPTURED_TXS) expect(nonTransparentBytes(indexedShape(t))).not.toBeNull();
  });
});
