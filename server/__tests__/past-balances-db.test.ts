import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resolveOrphanedInputs } from "../repair-fees";
import {
  PastBalancesTracker,
  addCheckpoints,
  dropCheckpointsFrom,
  balanceAtHeight,
  blockAtTime,
  loadMonthEnds,
  loadMonthTop,
  writeMonthEnd,
} from "../past-balances";
import "../pg-types";

/**
 * Past balances against a real Postgres: the walk with and without checkpoints, a month's end
 * wound back from the live list, and the refusals.
 *
 *   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/explorer \
 *     npx vitest run server/__tests__/past-balances-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_past_balances_test";
const withDatabase = (url: string, name: string): string => {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
};

const ZEC = 100_000_000;
/** The first second of September 2026. */
const SEPT = Date.UTC(2026, 8, 1) / 1000;
const MONTH = "2026-08-01";

type Io = [io: "in" | "out", address: string | null, value: number | null];

describeDb("past balances", () => {
  let pool: Pool;

  async function block(height: number, timestamp: number, io: Io[] = [], poolZat = 0) {
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count,
                          transparent_pool_zat)
       VALUES ($1, $2, $3, $4, 1000, 1, $5)`,
      [height, `h${height}`, `h${height - 1}`, timestamp, poolZat],
    );
    await pool.query(
      `INSERT INTO tx (txid, block_height, timestamp, is_coinbase, kind, size_bytes, version)
       VALUES ($1, $2, $3, false, 'transparent', 200, 5)`,
      [`t${height}`, height, timestamp],
    );
    for (const [ordinal, [side, address, value]] of io.entries()) {
      await pool.query(
        `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat, block_height)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [`t${height}`, side, ordinal, address, value, height],
      );
    }
  }
  /** The live list, as the follower keeps it: every address's sum up to `height`. */
  async function liveList(height: number) {
    await pool.query(
      `INSERT INTO chain_address_balance (address, balance_zat, received_zat, first_height, last_height)
       SELECT address, sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END), 0, 0, 0
         FROM tx_transparent_io WHERE address IS NOT NULL AND block_height <= $1
        GROUP BY address HAVING sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END) > 0`,
      [height],
    );
    await pool.query(
      `INSERT INTO chain_rich_list_meta (id, computed_height, unattributed_zat)
       SELECT TRUE, $1, COALESCE(sum(CASE WHEN io = 'out' THEN value_zat ELSE -value_zat END), 0)
         FROM tx_transparent_io WHERE address IS NULL AND block_height <= $1`,
      [height],
    );
  }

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
  beforeEach(async () => {
    await pool.query(
      `TRUNCATE address_balance_checkpoint, address_balance_checkpoint_state, rich_list_month,
                rich_list_month_top, chain_address_balance, chain_rich_list_meta,
                tx_transparent_io, tx, block CASCADE`,
    );
  });
  afterAll(async () => {
    await pool?.end();
  });

  it("states an address's balance at a height, and never a part of it", async () => {
    await block(10, 1_000, [["out", "t1a", 5 * ZEC]]);
    await block(11, 2_000, [["out", "t1b", ZEC]]);
    await block(12, 3_000, [
      ["in", "t1a", 5 * ZEC],
      ["out", "t1a", 2 * ZEC],
    ]);
    const at = (h: number, max?: number) => balanceAtHeight(pool, "t1a", h, max);
    expect(await at(9)).toEqual({ status: "measured", balanceZat: 0, lastChangeHeight: null });
    expect(await at(11)).toEqual({
      status: "measured",
      balanceZat: 5 * ZEC,
      lastChangeHeight: 10,
    });
    expect(await at(12)).toEqual({
      status: "measured",
      balanceZat: 2 * ZEC,
      lastChangeHeight: 12,
    });
    expect(await at(12, 2)).toEqual({ status: "unmeasured" });
    expect(await at(10, 1)).toMatchObject({ status: "measured" });
  });

  it("refuses a value it does not know, and a history with rows missing", async () => {
    await block(10, 1_000, [["out", "t1a", null]]);
    await block(11, 2_000, [["in", "t1b", ZEC]]);
    expect(await balanceAtHeight(pool, "t1a", 11)).toEqual({ status: "unmeasured" });
    expect(await balanceAtHeight(pool, "t1b", 11)).toEqual({ status: "unmeasured" });
  });

  it("answers the same with checkpoints, from a walk that would otherwise be too long", async () => {
    let zat = 0;
    const truth = new Map<number, number>();
    for (let h = 0; h < 30; h++) {
      const io: Io[] = [["out", "t1busy", (h + 1) * ZEC]];
      zat += (h + 1) * ZEC;
      if (h % 3 === 2) {
        io.push(["in", "t1busy", h * ZEC]);
        zat -= h * ZEC;
      }
      await block(h, 1_000 + h, io);
      truth.set(h, zat);
    }
    await block(30, 5_000, [["out", "t1quiet", ZEC]]);
    // Two passes, the second continuing from the first's checkpoints.
    expect(await addCheckpoints(pool, 0, 14, 5)).toBe(3);
    expect(await addCheckpoints(pool, 15, 30, 5)).toBe(4);
    const { rows } = await pool.query(
      "SELECT address, height, balance_zat FROM address_balance_checkpoint ORDER BY height",
    );
    // Each at the end of the block that holds the fifth row since the last one.
    expect(rows.map((r) => r.height)).toEqual([3, 7, 11, 15, 19, 23, 27]);
    expect(new Set(rows.map((r) => r.address))).toEqual(new Set(["t1busy"]));
    for (const r of rows) expect(r.balance_zat).toBe(truth.get(r.height));
    for (const [h, balanceZat] of truth) {
      expect(await balanceAtHeight(pool, "t1busy", h, 6)).toEqual({
        status: "measured",
        balanceZat,
        lastChangeHeight: h,
      });
    }
    // A height with no row of its own names the checkpoint's block or the last row's.
    expect(await balanceAtHeight(pool, "t1busy", 30, 6)).toMatchObject({ lastChangeHeight: 29 });
    // The watermark refuses a range already added or one that leaves a gap.
    expect(await addCheckpoints(pool, 15, 30, 5)).toBeNull();
    expect(await addCheckpoints(pool, 40, 50, 5)).toBeNull();
  });

  /** What ingest writes for an input whose output is not stored: no address, no value. */
  async function orphanInput(height: number, prevHeight: number) {
    await pool.query(
      `INSERT INTO tx_transparent_io (txid, io, ordinal, block_height, prev_txid, prev_vout)
       VALUES ($1, 'in', 0, $2, $3, 0)`,
      [`t${height}`, height, `t${prevHeight}`],
    );
  }
  const checkpoints = async () =>
    (
      await pool.query("SELECT height, balance_zat FROM address_balance_checkpoint ORDER BY height")
    ).rows.map((r) => [r.height, r.balance_zat / ZEC]);

  it("adds no checkpoint over an unresolved input, and drops those a repair puts in doubt", async () => {
    for (let h = 0; h < 10; h++) await block(h, 1_000 + h, [["out", "t1busy", ZEC]]);
    expect(await addCheckpoints(pool, 0, 9, 2)).toBe(5);
    await block(10, 2_000);
    await orphanInput(10, 1);
    await expect(addCheckpoints(pool, 10, 10, 2)).rejects.toThrow("block 10 is unresolved");
    // The same gap below checkpoints already added, then filled: those from there up go.
    await orphanInput(5, 0);
    expect(await resolveOrphanedInputs({ pool })).toBe(2);
    expect(await checkpoints()).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(await addCheckpoints(pool, 5, 10, 2)).toBe(3);
    expect(await balanceAtHeight(pool, "t1busy", 10, 2)).toMatchObject({ balanceZat: 8 * ZEC });
    // Nothing left to fill, nothing dropped.
    const before = await checkpoints();
    expect(await resolveOrphanedInputs({ pool })).toBe(0);
    expect(await checkpoints()).toEqual(before);
  });

  it("drops the checkpoints of a pass still open when the repair ran", async () => {
    for (let h = 0; h < 10; h++) await block(h, 1_000 + h, [["out", "t1busy", ZEC]]);
    expect(await addCheckpoints(pool, 0, 3, 2)).toBe(2);
    // A pass over 4..9 that has added its checkpoints and not committed them.
    const open = await pool.connect();
    await open.query("BEGIN");
    await open.query("UPDATE address_balance_checkpoint_state SET scanned_height = 9");
    await open.query("INSERT INTO address_balance_checkpoint VALUES ('t1busy', 7, 1)");
    const dropped = dropCheckpointsFrom(pool, 5);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await open.query("COMMIT");
    open.release();
    await dropped;
    expect((await checkpoints()).map(([h]) => h)).toEqual([1, 3]);
    const { rows } = await pool.query(
      "SELECT scanned_height FROM address_balance_checkpoint_state",
    );
    expect(rows[0].scanned_height).toBe(4);
  });

  /** One pass of the tracker over `heights` empty blocks, some statements timing out. */
  async function pass(heights: number, over: { ready?: boolean; slowAbove?: number }) {
    await pool.query(
      `INSERT INTO block (height, hash, prev_hash, timestamp, size_bytes, tx_count)
       SELECT h, 'h' || h, 'h' || (h - 1), 1000 + h, 1000, 1 FROM generate_series(0, $1::int) h`,
      [heights + 100],
    );
    const tried: number[] = [];
    const connect = async () => {
      const client = await pool.connect();
      const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
      return new Proxy(client, {
        get: (target, key) => {
          if (key !== "query") {
            const v = Reflect.get(target, key) as unknown;
            return typeof v === "function" ? (v.bind(target) as unknown) : v;
          }
          return async (sql: string, params?: number[]) => {
            if (sql.includes("SELECT DISTINCT i.address")) {
              const size = params![1]! - params![0]! + 1;
              tried.push(size);
              if (size > (over.slowAbove ?? Infinity)) {
                throw Object.assign(new Error("canceling statement"), { code: "57014" });
              }
            }
            return query(sql, params);
          };
        },
      });
    };
    const tracker = new PastBalancesTracker({
      pool: { query: pool.query.bind(pool), connect } as unknown as Pool,
      pacer: () => ({ preflight: async () => undefined, afterUnit: async () => "go" }) as never,
      ready: async () => over.ready ?? true,
      log: () => undefined,
      now: () => 0,
    });
    const error = await tracker.refresh().then(
      () => null,
      (e: Error) => e.message,
    );
    const { rows } = await pool.query(
      "SELECT scanned_height FROM address_balance_checkpoint_state",
    );
    return { tried, error, scanned: (rows[0]?.scanned_height as number | undefined) ?? -1 };
  }

  it("cuts a range that runs out of time, and goes on", async () => {
    const r = await pass(4_000, { slowAbove: 1_000 });
    expect(r).toEqual({ tried: [2_000, 1_000, 1_000, 1_000, 1_000], error: null, scanned: 3_999 });
  });

  it("gives up a pass whose smallest range still runs out of time", async () => {
    const r = await pass(2_000, { slowAbove: 0 });
    expect(r).toEqual({
      tried: [2_000, 1_000, 500, 250, 125],
      error: "canceling statement",
      scanned: -1,
    });
  });

  it("waits for the other passes over the chain", async () => {
    expect((await pass(2_000, { ready: false })).tried).toEqual([]);
  });

  async function august(poolZat: number) {
    await block(100, SEPT - 5_000, [
      ["out", "t1a", 500 * ZEC],
      ["out", "t1b", 20 * ZEC],
      ["out", "t1c", 20 * ZEC],
      ["out", null, 3 * ZEC],
    ]);
    // A header time ahead of its child's: the month's end is its highest block, 102.
    await block(101, SEPT + 10);
    await block(102, SEPT - 1, [["out", "t1d", ZEC / 2]], poolZat);
    await block(103, SEPT + 20, [
      ["in", "t1a", 500 * ZEC], // emptied since, so no longer on the live list
      ["out", "t1new", 400 * ZEC],
      ["out", null, 100 * ZEC],
    ]);
    for (let h = 104; h <= 202; h++) await block(h, SEPT + h * 10);
  }

  it("winds the live list back to the month's highest block", async () => {
    await august(543.5 * ZEC);
    await liveList(202);
    expect(await writeMonthEnd(pool, MONTH)).toBe("written");
    const [m] = await loadMonthEnds(pool, MONTH, "2026-09-01");
    expect(m).toMatchObject({ month: MONTH, height: 102, unattributedZat: 3 * ZEC });
    expect(m!.bands.map((b) => b.addresses)).toEqual([1, 0, 2, 1, 0, 0, 0]);
    expect(m!.bands.map((b) => b.totalZat / ZEC)).toEqual([0.5, 0, 40, 500, 0, 0, 0]);
    expect(m!.topZat.map((t) => t.totalZat / ZEC)).toEqual([540.5, 540.5, 540.5]);
    expect((await loadMonthTop(pool, MONTH, 0, 3)).map((h) => [h.rank, h.address])).toEqual([
      [1, "t1a"],
      [2, "t1b"],
      [3, "t1c"],
    ]);
    expect(await loadMonthTop(pool, MONTH, 3, 5)).toEqual([
      { rank: 4, address: "t1d", balanceZat: ZEC / 2 },
    ]);
  });

  it("writes nothing when the balances do not add up to the node's pool", async () => {
    await august(543 * ZEC);
    await liveList(202);
    await expect(writeMonthEnd(pool, MONTH)).rejects.toThrow("do not add up");
    expect(await loadMonthEnds(pool, MONTH, "2026-09-01")).toEqual([]);
  });

  it("says so, once, when a month is too far back to wind to", async () => {
    await august(543.5 * ZEC);
    await liveList(202);
    await pool.query("UPDATE chain_rich_list_meta SET computed_height = 102 + 20001");
    const logged: string[] = [];
    const tracker = new PastBalancesTracker({
      pool,
      pacer: () => ({}) as never,
      log: (line) => logged.push(line),
      now: () => (SEPT + 86_400) * 1000,
    });
    await tracker.refresh();
    await tracker.refresh();
    expect(logged).toEqual([expect.stringContaining("too late")]);
    expect(await loadMonthEnds(pool, MONTH, "2026-09-01")).toEqual([]);
  });

  it("waits until the month's last block is deep enough", async () => {
    await august(543.5 * ZEC);
    await liveList(201);
    expect(await writeMonthEnd(pool, MONTH)).toBe("waiting");
  });

  it("reads a moment as the highest block stamped by then", async () => {
    await august(0);
    expect(await blockAtTime(pool, SEPT - 1)).toEqual({
      height: 102,
      hash: "h102",
      timestamp: SEPT - 1,
      tip: 202,
    });
    expect(await blockAtTime(pool, 5)).toBeNull();
  });
});
