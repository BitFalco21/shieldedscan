// @vitest-environment node
import { readFileSync } from "node:fs";
import { get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MempoolRecorder, PostgresMempoolStore } from "../mempool-recorder";
import { createPool } from "../pg-pool";
import { PostgresChainStore } from "../postgres-chain-store";
import { StreamReader, streamPool } from "../stream/reader";
import { createStreamService, type StreamService } from "../stream/service";
import { WebSocket } from "ws";
import { base58checkEncode } from "@/domain/encoding/base58check";
import type { AddressesEvent } from "../stream/events";
import { chainBlock, freshDatabase } from "./support/rollup-chain";

/**
 * The stream against a real Postgres that the follower's own store and the mempool recorder write,
 * with a client connected throughout. The stream's own connection may only read.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/__tests__/stream-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const TEST_DB = "explorer_stream_test";
const BASE = 3_500_000;
const now = () => Math.floor(Date.now() / 1000);

type Spent = [txid: string, vout: number];
interface Shape {
  mined: string | null;
  paid: [address: string, valueZat: number][];
  spent: Spent[];
}

describeDb("the live stream over Postgres", () => {
  let pool: Pool;
  let readOnly: Pool;
  let chain: PostgresChainStore;
  let recorder: MempoolRecorder;
  let service: StreamService;
  let res: IncomingMessage;
  let text = "";
  const failures: string[] = [];
  /** What the recorder's node lists, and the tip it is on. */
  const node = { mempool: {} as Record<string, object>, tip: { height: BASE + 4, hash: "tip-4" } };

  /** One block on a chain of one fork, linked to whatever block is really below it. */
  async function ingest(height: number, fork: string, parentFork = fork): Promise<string> {
    const parsed = chainBlock({ height, time: 1_798_000_000 + height, template: "coinbase", fork });
    const parent = chainBlock({
      height: height - 1,
      time: 0,
      template: "coinbase",
      fork: parentFork,
    });
    parsed.block.prevHash = parent.block.hash;
    await chain.ingestBlock(parsed);
    return parsed.block.hash;
  }

  const events = (): { type: string; data: Record<string, unknown> }[] =>
    [...text.matchAll(/^event: (.+)\ndata: (.+)\n$/gm)].map((m) => ({
      type: m[1]!,
      data: JSON.parse(m[2]!) as Record<string, unknown>,
    }));
  const since = (mark: number) => events().slice(mark);
  const until = (check: () => void, timeout = 8_000) =>
    vi.waitFor(check, { timeout, interval: 50 });

  beforeAll(async () => {
    const url = await freshDatabase(DATABASE_URL!, TEST_DB);
    pool = createPool(url);
    await pool.query(readFileSync("server/schema.sql", "utf8"));
    chain = new PostgresChainStore(pool, { maintainRichList: false });
    for (let i = 0; i < 5; i += 1) await ingest(BASE + i, "a");

    recorder = new MempoolRecorder({
      rpc: {
        mempool: async () => node.mempool,
        tip: async () => node.tip,
        transaction: async () => {
          throw new Error("no body");
        },
      },
      store: new PostgresMempoolStore(pool),
      network: "mainnet",
      log: () => undefined,
    });
    node.mempool["c".repeat(64)] = { size: 300, fee: 0.0001, time: now(), height: BASE + 4 };
    await recorder.pass();

    const readOnlyUrl = new URL(url);
    readOnlyUrl.searchParams.set("options", "-c default_transaction_read_only=on");
    readOnly = streamPool(readOnlyUrl.toString());
    service = createStreamService({
      reader: new StreamReader(readOnly),
      report: (message) => failures.push(message),
    });
    await new Promise<void>((resolve) => service.server.listen(0, "127.0.0.1", resolve));
    service.start();
    const { port } = service.server.address() as AddressInfo;
    res = await vi.waitFor(
      () =>
        new Promise<IncomingMessage>((resolve, reject) => {
          get({ port, host: "127.0.0.1", path: "/v1/stream", agent: false }, (r) => {
            if (r.statusCode === 200) resolve(r);
            else reject(new Error(String(r.statusCode)));
          }).on("error", reject);
        }),
      { timeout: 8_000 },
    );
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => (text += chunk));
    await until(() => expect(events()[0]?.type).toBe("hello"));
  }, 60_000);

  afterAll(async () => {
    await service?.stop();
    await readOnly?.end();
    await pool?.end();
  });

  it("greets with the chain the index holds, and vouches for both channels", () => {
    const hello = events()[0]!.data as {
      blocks: { height: number }[];
      channels: Record<string, { vouched: boolean }>;
    };
    expect(hello.blocks.map((b) => b.height)).toEqual([4, 3, 2, 1, 0].map((i) => BASE + i));
    expect(hello.channels.blocks!.vouched).toBe(true);
    expect(hello.channels.mempool!.vouched).toBe(true);
    // What was pending before the start is not news.
    expect(events()).toHaveLength(1);
  });

  it("replays a reorg made by the follower's own store", async () => {
    const mark = events().length;
    const joined = await ingest(BASE + 5, "a");
    await until(() => expect(since(mark)).toHaveLength(1));
    await chain.rollbackAbove(BASE + 3);
    await until(() => expect(since(mark)).toHaveLength(2));
    const replaced = [await ingest(BASE + 4, "b", "a"), await ingest(BASE + 5, "b")];
    await until(() => expect(since(mark)).toHaveLength(4));

    const [block, reorg, ...replacement] = since(mark);
    expect(block).toMatchObject({ type: "block", data: { height: BASE + 5, hash: joined } });
    expect(reorg).toMatchObject({
      type: "reorg",
      data: { fromHeight: BASE + 4, removed: [{ height: BASE + 5 }, { height: BASE + 4 }] },
    });
    expect(replacement.map((e) => [e.type, e.data.hash])).toEqual(
      replaced.map((hash) => ["block", hash]),
    );
    const { rows } = await pool.query("SELECT * FROM block WHERE height = $1", [BASE + 5]);
    expect(replacement[1]!.data).toEqual({
      height: BASE + 5,
      hash: rows[0].hash,
      prevHash: rows[0].prev_hash,
      timestamp: Number(rows[0].timestamp),
      txCount: rows[0].tx_count,
    });
  }, 30_000);

  it("tells a watcher what each block did to its addresses, and what a replacement did instead", async () => {
    const address = (n: number) =>
      base58checkEncode(Uint8Array.from([0x1c, 0xb8, ...new Array<number>(20).fill(n)]));
    const [mine, brandNew] = [address(1), address(2)];
    const { port } = service.server.address() as AddressInfo;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/v1/stream?channels=blocks`);
    const told: AddressesEvent[] = [];
    let watching = false;
    socket.on("open", () => socket.send(JSON.stringify({ watch: [mine, brandNew] })));
    socket.on("message", (text) => {
      const { event, data } = JSON.parse(String(text)) as { event: string; data: AddressesEvent };
      if (event === "watching") watching = true;
      if (event === "addresses") told.push(data);
    });
    const block = async (height: number, fork: string, parent: string, shape: Shape) => {
      const parsed = chainBlock({ height, time: 1_798_000_000 + height, template: "mixed", fork });
      parsed.block.prevHash = parent;
      const [coinbase, spend] = parsed.transactions;
      parsed.transactions = [coinbase!, spend!];
      parsed.block.txids = parsed.transactions.map((t) => t.txid);
      const output = spend!.outputs[0]!;
      coinbase!.outputs = [{ ...coinbase!.outputs[0]!, address: shape.mined, valueZat: 700 }];
      spend!.outputs = shape.paid.map(([to, valueZat], ordinal) => ({
        ...output,
        ordinal,
        address: to,
        valueZat,
      }));
      spend!.inputRefs = shape.spent.map(([prevTxid, prevVout], ordinal) => ({
        ...spend!.inputRefs[0]!,
        ordinal,
        prevTxid,
        prevVout,
      }));
      await chain.ingestBlock(parsed);
      return { hash: parsed.block.hash, coinbase: coinbase!.txid, spend: spend!.txid };
    };
    try {
      await until(() => expect(watching).toBe(true));
      const tip = await pool.query<{ height: number; hash: string }>(
        "SELECT height, hash FROM block ORDER BY height DESC LIMIT 1",
      );
      const { height, hash } = tip.rows[0]!;
      const unknown: Spent = ["f".repeat(64), 0];
      const first = await block(height + 1, "c", hash, { mined: mine, paid: [], spent: [unknown] });
      await until(() => expect(told).toHaveLength(1));
      expect(told[0]).toMatchObject({
        block: { height: height + 1, hash: first.hash },
        movements: [
          { address: mine, txid: first.coinbase, coinbase: true, receivedZat: 700, sentZat: 0 },
        ],
        unresolvedInputs: 1,
      });
      // A spend with change, then the same height again with a payment to an address never seen.
      const change = { mined: null, paid: [[mine, 100]], spent: [[first.coinbase, 0]] } as Shape;
      const second = await block(height + 2, "d", first.hash, change);
      await until(() => expect(told).toHaveLength(2));
      expect(told[1]).toMatchObject({
        movements: [{ address: mine, txid: second.spend, receivedZat: 100, sentZat: 700 }],
        unresolvedInputs: 0,
      });
      await chain.rollbackAbove(height + 1);
      const paid = { mined: null, paid: [[brandNew, 600]], spent: [[first.coinbase, 0]] } as Shape;
      const third = await block(height + 2, "e", first.hash, paid);
      await until(() => expect(told).toHaveLength(3));
      expect(told[2]).toMatchObject({ block: { hash: third.hash } });
      expect("movements" in told[2]! && told[2].movements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ address: mine, receivedZat: 0, sentZat: 700 }),
          expect.objectContaining({ address: brandNew, receivedZat: 600, sentZat: 0 }),
        ]),
      );
      await chain.rollbackAbove(height);
      const undone = { type: "reorg", data: expect.objectContaining({ fromHeight: height + 1 }) };
      await until(() => expect(events().at(-1)).toEqual(undone));
    } finally {
      socket.terminate();
    }
  }, 30_000);

  it("refuses a block whose transactions are not all there", async () => {
    const reader = new StreamReader(readOnly);
    const { blocks } = await reader.blocks();
    const newest = blocks.reduce((a, b) => (b.height > a.height ? b : a));
    await expect(reader.movements({ ...newest, txCount: newest.txCount + 1 })).rejects.toThrow(
      /transactions, the index/,
    );
    expect(await reader.movements({ ...newest, hash: "gone" })).toBeNull();
  });

  it("announces a transaction the recorder lists, once, with an unknown kind said to be so", async () => {
    // The recorder's last pass may be long ago, and the gap that this opened is not what is tested.
    await recorder.pass();
    await until(() => {
      const gaps = events().filter((e) => e.type === "gap" && e.data.channel === "mempool");
      expect(gaps.at(-1)?.data.to).not.toBeNull();
    });
    const mark = events().length;
    const txid = "d".repeat(64);
    node.mempool[txid] = { size: 208, fee: 0.00002, time: now(), height: BASE + 4 };
    await recorder.pass();
    await until(() => expect(since(mark)).toHaveLength(1), 10_000);
    expect(since(mark)[0]).toEqual({
      type: "transaction",
      data: {
        txid,
        seenAt: expect.any(Number) as number,
        sizeBytes: 208,
        feeZat: 2_000,
        feeRateZatPerByte: 9.61538,
        kind: null,
        unknowns: { kind: "unmeasured" },
      },
    });
    await recorder.pass();
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(since(mark)).toHaveLength(1);
  }, 30_000);

  it("turns a database that stops answering into gaps, and tells what happened meanwhile", async () => {
    const mark = events().length;
    await recorder.pass();
    // A lock held on the tables: the reads wait, as they do when the disk stalls.
    const blocker = await pool.connect();
    await blocker.query("BEGIN; LOCK TABLE block, mempool_tx IN ACCESS EXCLUSIVE MODE");
    try {
      await until(
        () => expect(since(mark).filter((e) => e.data.reason === "read-failed")).toHaveLength(2),
        25_000,
      );
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
    const hash = await ingest(BASE + 6, "b");
    await recorder.pass();
    await until(() => {
      const closed = since(mark).filter((e) => e.type === "gap" && e.data.to !== null);
      expect(closed.map((e) => e.data.channel)).toEqual(
        expect.arrayContaining(["blocks", "mempool"]),
      );
      expect(since(mark)).toContainEqual(
        expect.objectContaining({ type: "block", data: expect.objectContaining({ hash }) }),
      );
    }, 15_000);
    expect(failures.join("\n")).toMatch(/read failed/);
  }, 60_000);

  it("survives losing its connections", async () => {
    const mark = events().length;
    await pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = $1 AND query LIKE '%json_agg%' AND pid <> pg_backend_pid()`,
      [TEST_DB],
    );
    const hash = await ingest(BASE + 7, "b");
    await until(() =>
      expect(since(mark)).toContainEqual(
        expect.objectContaining({ type: "block", data: expect.objectContaining({ hash }) }),
      ),
    );
  }, 30_000);

  it("stops vouching for a chain whose newest block our node has replaced", async () => {
    const mark = events().length;
    node.tip = { height: BASE + 7, hash: "another-block" };
    const vouched = () =>
      since(mark)
        .filter((e) => e.type === "heartbeat")
        .map((e) => (e.data.channels as Record<string, { vouched: boolean }>).blocks!.vouched);
    const poll = setInterval(() => void recorder.pass(), 1_000);
    try {
      await until(() => expect(vouched()).toContain(false), 45_000);
    } finally {
      clearInterval(poll);
    }
    const { nodeTip } = await new StreamReader(readOnly).blocks();
    expect(nodeTip).toEqual({ ...node.tip, seenAt: expect.any(Number) as number });
    // Well before the minute after which it is announced as a gap.
    expect(since(mark).filter((e) => e.type === "gap" && e.data.channel === "blocks")).toEqual([]);
  }, 60_000);

  it.each([
    [
      "mempool_tip_seen_at",
      "SELECT height, seen_at FROM mempool_tip_seen ORDER BY seen_at DESC LIMIT 1",
    ],
    ["mempool_tx_polled", "SELECT txid FROM mempool_tx WHERE first_polled_at >= 1798000000"],
  ])("finds the newest rows through %s, however many came before", async (index, sql) => {
    const client = await pool.connect();
    try {
      await client.query("SET enable_seqscan = off");
      const { rows } = await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${sql}`);
      const plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
      expect(plan).toMatch(new RegExp(`${index}\\b`));
    } finally {
      await client.query("RESET enable_seqscan");
      client.release();
    }
  });

  it("leaves the recorder's later writes to a row off every index", async () => {
    const store = new PostgresMempoolStore(pool);
    // Few enough that every version of them fits on one page, which such an update needs.
    const txids = Array.from({ length: 5 }, (_, i) => i.toString(16).padStart(64, "e"));
    const row = { firstSeen: now(), entryHeight: BASE, firstPolledAt: now(), spanId: 1 };
    const rest = { censoredReason: null, sizeBytes: 300, feeZat: 1_000 };
    const updates = async () => {
      const client = await pool.connect();
      try {
        await client.query("SELECT pg_stat_force_next_flush()");
        const { rows } = await client.query<{ all: number; hot: number }>(
          `SELECT n_tup_upd::int AS all, n_tup_hot_upd::int AS hot
             FROM pg_stat_user_tables WHERE relname = 'mempool_tx'`,
        );
        return rows[0]!;
      } finally {
        client.release();
      }
    };
    await pool.query("VACUUM FULL mempool_tx");
    await store.upsert(txids.map((txid) => ({ txid, ...row, ...rest })));
    const before = await updates();
    await store.setActions(txids.map((txid) => ({ txid, actions: 2 })));
    await store.setKinds(txids.map((txid) => ({ txid, kind: "mixed" as const })));
    await vi.waitFor(async () => {
      const after = await updates();
      expect(after.all - before.all).toBe(10);
      expect(after.hot - before.hot).toBe(10);
    }, 5_000);
  }, 20_000);
});
