// @vitest-environment node
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";
import { WebSocket } from "ws";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fixture from "@/data/chain/__fixtures__/block-3426950.json";
import type { RpcTransaction } from "@/data/chain/rpc-types";
import type { CrossChainTransfer } from "@/domain";
import { MempoolRecorder, PostgresMempoolStore } from "../mempool-recorder";
import { createPool } from "../pg-pool";
import { ChainIndexStore } from "../chain-index-store";
import { PostgresChainStore } from "../postgres-chain-store";
import { PostgresStorePort } from "../postgres-crosschain-store";
import type { MinedEvent, PendingEvent, SwapEvent } from "../stream/events";
import { HELD_SQL, OWNERS_SQL, StreamReader, streamPool } from "../stream/reader";
import { createStreamService, type StreamService } from "../stream/service";
import { toTransactionListItem, toTransfer } from "../v1/map";
import { chainBlock, freshDatabase } from "./support/rollup-chain";

/**
 * Pending payments, mined transactions and swaps against a real Postgres, written by the recorder, the
 * follower's store and the swap store, and read by the stream over a connection that may only read.
 *
 *   TEST_DATABASE_URL=postgres://explorer:test@127.0.0.1:55432/explorer \
 *     npx vitest run --no-file-parallelism server/__tests__/stream-complete-db.test.ts
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;
const BASE = 3_500_000;
const now = () => Math.floor(Date.now() / 1000);
const id = (n: number) => n.toString(16).padStart(64, "0");
const until = (check: () => void, timeout = 10_000) => vi.waitFor(check, { timeout, interval: 50 });

const transfer = (n: number, over: Partial<CrossChainTransfer> = {}): CrossChainTransfer => ({
  id: `near-intents-${n}`,
  direction: "in",
  protocol: "near-intents",
  counterpartChain: "ETH",
  counterpartAsset: "USDC",
  counterpartAmount: 12.5,
  counterpartIsSynthetic: false,
  counterpartTxHash: null,
  counterpartAddress: null,
  zcashTxid: id(n),
  zcashAddress: null,
  zecAmountZat: 1_000 + n,
  usdValueAtSwap: 12.345678901234567,
  counterpartUsdAtSwap: 12.4,
  venueDepositAddress: `deposit-${n}`,
  timestamp: now() - 300,
  status: "completed",
  ...over,
});

describeDb("the complete stream over Postgres", () => {
  let pool: Pool;
  let readOnly: Pool;
  let reader: StreamReader;
  let chain: PostgresChainStore;
  let swaps: PostgresStorePort;
  let recorder: MempoolRecorder;
  let service: StreamService;
  const node = {
    mempool: {} as Record<string, object>,
    bodies: new Map<string, RpcTransaction>(),
    tip: { height: BASE + 4, hash: "tip-4" },
  };

  const ingest = async (height: number) => {
    const parsed = chainBlock({ height, time: 1_798_000_000 + height, template: "coinbase" });
    await chain.ingestBlock(parsed);
  };

  beforeAll(async () => {
    const url = await freshDatabase(DATABASE_URL!, "explorer_stream_complete_test");
    pool = createPool(url);
    await pool.query(readFileSync("server/schema.sql", "utf8"));
    chain = new PostgresChainStore(pool, { maintainRichList: false });
    swaps = new PostgresStorePort(url);
    for (let i = 0; i < 5; i += 1) await ingest(BASE + i);
    recorder = new MempoolRecorder({
      rpc: {
        mempool: async () => node.mempool,
        tip: async () => node.tip,
        transaction: async (txid) => node.bodies.get(txid)!,
      },
      store: new PostgresMempoolStore(pool),
      network: "mainnet",
      log: () => undefined,
    });
    await recorder.pass();
    const readOnlyUrl = new URL(url);
    readOnlyUrl.searchParams.set("options", "-c default_transaction_read_only=on");
    readOnly = streamPool(readOnlyUrl.toString());
    reader = new StreamReader(readOnly);
    service = createStreamService({ reader, report: () => undefined });
    await new Promise<void>((resolve) => service.server.listen(0, "127.0.0.1", resolve));
  }, 60_000);

  afterAll(async () => {
    await service?.stop();
    await readOnly?.end();
    await swaps?.close();
    await pool?.end();
  });

  describe("what the stream reads", () => {
    it("names each output's owner in the order asked, and tells nobody from not found", async () => {
      const { rows } = await pool.query<{ txid: string }>("SELECT txid FROM tx LIMIT 1");
      const { txid } = rows[0]!;
      await pool.query(
        `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat, pq_lock) VALUES
           ($1, 'out', 90, 't1mine', 70, NULL), ($1, 'out', 91, NULL, 80, NULL),
           ($1, 'out', 92, NULL, 90, 'ab12'), ($1, 'in', 93, 't1spender', 5, NULL)`,
        [txid],
      );
      try {
        const asked = [92, 7_777, 91, 90, 93, 90].map((n): [string, number] => [txid, n]);
        expect(await reader.owners([...asked, [id(1), 0]])).toEqual([
          { to: "ab12", zat: 90 },
          null,
          { to: null, zat: 80 },
          { to: "t1mine", zat: 70 },
          null,
          { to: "t1mine", zat: 70 },
          null,
        ]);
      } finally {
        await pool.query("DELETE FROM tx_transparent_io WHERE ordinal BETWEEN 90 AND 93");
      }
    });

    it("tells what is held, what left with a side, and when our index passed where it left", async () => {
      const store = new PostgresMempoolStore(pool);
      const row = { firstSeen: 5, entryHeight: 1, firstPolledAt: 6, spanId: 1 };
      const rest = { censoredReason: null, sizeBytes: 300, feeZat: 1_000 };
      const all = [1, 2, 3, 4, 5, 6].map(id);
      await store.upsert(all.map((txid) => ({ txid, ...row, ...rest })));
      const side = { spends: [], pays: [] };
      const mined = (await pool.query<{ txid: string }>("SELECT txid FROM tx LIMIT 1")).rows[0]!;
      await store.upsert([{ txid: mined.txid, ...row, ...rest }]);
      await store.setSides(
        [id(2), id(3), id(4), id(5), id(99), mined.txid].map((txid) => ({ txid, side })),
      );
      await store.markGone([id(3), mined.txid], 10, BASE + 3, true); // a block above it is indexed
      await store.markGone([id(4)], 10, BASE + 4, true); // none is yet
      await store.markGone([id(5)], 10, null as never, true); // the tip was not read
      await store.markGone([id(6)], 10, BASE + 3, true); // left unread
      const { span, rows } = await reader.held(0);
      expect(span).toMatchObject({ closedAt: null, lastPollAt: expect.any(Number) as number });
      const byTxid = new Map(rows.map((r) => [r.txid, r]));
      expect([...byTxid.keys()].sort()).toEqual([...all.slice(0, 5), mined.txid].sort());
      const shown = (txid: string) => {
        const { goneAt, stored, minedHeight, goneBlockAt } = byTxid.get(txid)!;
        return [goneAt, stored, minedHeight, goneBlockAt !== null];
      };
      expect(shown(id(1))).toEqual([null, false, null, false]);
      expect(shown(id(2))).toEqual([null, true, null, false]);
      expect(shown(id(3))).toEqual([10, true, null, true]);
      expect(shown(id(4))).toEqual([10, true, null, false]);
      expect(shown(id(5))).toEqual([10, true, null, false]);
      expect(shown(mined.txid)).toEqual([10, true, expect.any(Number), true]);
      const { minedHeight, minedHash } = byTxid.get(mined.txid)!;
      const block = await pool.query("SELECT hash FROM block WHERE height = $1", [minedHeight]);
      expect(minedHash).toBe(block.rows[0].hash);
      const without = await reader.held(minedHeight!);
      expect(without.rows.map((r) => r.txid).sort()).toEqual(all.slice(0, 5).sort());

      // An hour of a flood is more than our node may hold at once, and is no reason to go blind.
      await pool.query(
        `INSERT INTO mempool_tx (txid, first_seen, first_polled_at, span_id, gone_at, gone_tip_height)
         SELECT 'flood-' || i, 5, 6, 1, 10, $1 FROM generate_series(1, 20001) i`,
        [BASE + 4],
      );
      await pool.query(
        `INSERT INTO mempool_transparent SELECT 'flood-' || i, '[]', '[]' FROM generate_series(1, 20001) i`,
      );
      expect((await reader.held(0)).rows.length).toBeGreaterThan(20_001);
      await pool.query("UPDATE mempool_tx SET gone_at = NULL WHERE txid LIKE 'flood-%'");
      await expect(reader.held(0)).rejects.toThrow(/too many held/);
      expect(await reader.sides([id(2), id(1)])).toEqual([{ txid: id(2), ...side }]);
      await pool.query("TRUNCATE mempool_tx, mempool_transparent");
    });

    it("lists a block over several pages as `/v1` does, or refuses it", async () => {
      const height = BASE - 1;
      const parsed = chainBlock({ height, time: 1_798_000_000, template: "mixed" });
      const [coinbase, other] = parsed.transactions;
      parsed.transactions = [
        coinbase!,
        ...Array.from({ length: 149 }, (_, i) => ({
          ...other!,
          inputRefs: [],
          txid: id(5_000 + i),
        })),
      ];
      parsed.block.txids = parsed.transactions.map((t) => t.txid);
      await chain.ingestBlock(parsed);
      const { hash, prevHash, timestamp } = parsed.block;
      const block = { height, hash, prevHash, timestamp, txCount: 150 };
      const listed = (await reader.mined(block))!;
      expect(new Set(listed.map((t) => t.txid)).size).toBe(150);
      const index = new ChainIndexStore(pool);
      const first = await index.listBlockTransactions(height, { limit: 100 });
      expect(listed.slice(0, 100)).toEqual(first.items.map(toTransactionListItem));
      await expect(reader.mined({ ...block, txCount: 151 })).rejects.toThrow(/the index 150/);
      expect(await reader.mined({ ...block, hash: "another" })).toBeNull();
    });

    it("reads the swaps written lately among the recent ones, as `/v1` shows them", async () => {
      await swaps.upsert([
        transfer(1),
        transfer(2, { timestamp: now() - 90_000 }),
        transfer(3, { counterpartAsset: "THOR.TCY" }),
      ]);
      const read = async (from: number, since: number) =>
        (await reader.swaps(from, since)).swaps.map((s) => s.id);
      expect(await read(now() - 86_400, 0)).toContain("near-intents-1");
      expect(await read(now() - 86_400, 0)).not.toContain("near-intents-2");
      expect(await read(0, now() + 60)).toEqual([]);
      const mine = (await reader.swaps(0, 0)).swaps.find((s) => s.id === "near-intents-1");
      expect(mine).toEqual(toTransfer((await swaps.get("near-intents-1"))!));
      await swaps.markSuccess("near-intents", 1_798_000_005);
      expect((await reader.swaps(0, 0)).venues).toEqual([
        { venue: "near-intents", lastSuccessAt: 1_798_000_005 },
      ]);
      await swaps.markSuccess("near-intents", now());
    });

    it("finds owners and held rows by their keys, whatever the statistics say", async () => {
      const client = await pool.connect();
      try {
        // Rows enough that a scan would cost, under a transaction that is undone.
        await client.query("BEGIN");
        await client.query("ALTER TABLE tx_transparent_io DISABLE TRIGGER ALL");
        await client.query(
          `INSERT INTO tx_transparent_io (txid, io, ordinal, address, value_zat)
           SELECT md5((i / 40)::text) || md5((i / 40)::text), CASE i % 2 WHEN 0 THEN 'out' ELSE 'in' END,
                  i % 40, 't1' || i, 1 FROM generate_series(1, 200000) i`,
        );
        await client.query("ANALYZE tx_transparent_io");
        const asked = Array.from({ length: 1_500 }, (_, i) => id(i));
        const plan = async (sql: string, values: unknown[] = []) => {
          const { rows } = await client.query<{ "QUERY PLAN": string }>(`EXPLAIN ${sql}`, values);
          return rows.map((r) => r["QUERY PLAN"]).join("\n");
        };
        const owners = await plan(OWNERS_SQL, [asked, asked.map(() => 0)]);
        expect(owners).toMatch(/Index Scan using tx_transparent_io_pkey/);
        expect(owners).not.toMatch(/Seq Scan/);
        // One probe a row into the largest tables, never a join the planner could turn into a scan.
        expect(await plan(HELD_SQL, [0])).not.toMatch(/Cond: .*\bx\.txid.*mempool/);
        const startedAt = performance.now();
        await client.query(OWNERS_SQL, [asked, asked.map(() => 0)]);
        expect(performance.now() - startedAt).toBeLessThan(500);
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    }, 60_000);
  });

  it("follows a payment from our node to its block, with its transaction list and a swap", async () => {
    // A real transaction with one input and one output; what it spends was paid to the same address.
    const place = 3;
    const body = (fixture as unknown as { tx: RpcTransaction[] }).tx[place]!;
    const txid = id(0xabc);
    const whole = chainBlock({
      height: BASE + 5,
      time: 1_798_000_000 + BASE + 5,
      template: "mixed",
      txids: { [place]: txid },
    });
    const mine = whole.transactions[place]!;
    const { address, valueZat } = mine.outputs[0]!;
    const parentBlock = chainBlock({ height: BASE - 2, time: 1_797_000_000, template: "mixed" });
    const [parentCoinbase, parent] = parentBlock.transactions;
    parentBlock.transactions = [
      parentCoinbase!,
      {
        ...parent!,
        txid: body.vin[0]!.txid!,
        inputRefs: [],
        outputs: [{ ...mine.outputs[0]!, valueZat: valueZat + 5_000 }],
      },
    ];
    parentBlock.block.txids = parentBlock.transactions.map((t) => t.txid);
    await chain.ingestBlock(parentBlock);
    service.start();
    const { port } = service.server.address() as AddressInfo;
    const messages: { event: string; data: unknown }[] = [];
    const of = <T>(event: string) =>
      messages.filter((m) => m.event === event).map((m) => m.data as T);
    const poll = setInterval(() => void recorder.pass().then(() => recorder.drainActions()), 1_000);
    const url = `ws://127.0.0.1:${port}/v1/stream?channels=blocks,mempool,mined,swaps`;
    const socket = await vi.waitFor(
      () =>
        new Promise<WebSocket>((resolve, reject) => {
          const opening = new WebSocket(url);
          opening.on("message", (text) => messages.push(JSON.parse(String(text)) as never));
          opening.on("open", () => resolve(opening)).on("error", reject);
        }),
      { timeout: 10_000, interval: 200 },
    );
    try {
      socket.send(JSON.stringify({ watch: [address] }));
      const pending = () => of<PendingEvent>("pending").at(-1);
      await until(() => expect(pending()).toMatchObject({ transactions: [], unread: 0 }));

      node.bodies.set(txid, { ...body, txid });
      node.mempool = { [txid]: { size: 300, fee: 0.0001, time: now(), height: BASE + 4 } };
      await until(() => expect(pending()!.transactions).toHaveLength(1));
      const moved = { address, receivedZat: valueZat, sentZat: valueZat + 5_000 };
      expect(pending()!.transactions).toEqual([
        {
          txid,
          seenAt: expect.any(Number) as number,
          leftAt: null,
          unresolvedInputs: 0,
          movements: [moved],
        },
      ]);

      node.mempool = {};
      node.tip = { height: BASE + 5, hash: "tip-5" };
      await until(() => expect(pending()!.transactions![0]?.leftAt).toEqual(expect.any(Number)));
      whole.block.prevHash = chainBlock({
        height: BASE + 4,
        time: 0,
        template: "coinbase",
      }).block.hash;
      whole.transactions = [whole.transactions[0]!, mine];
      whole.block.txids = whole.transactions.map((t) => t.txid);
      await chain.ingestBlock(whole);
      await until(() => expect(pending()!.transactions).toEqual([]));
      const order = messages.map((m) => m.event);
      expect(order.lastIndexOf("addresses")).toBeLessThan(order.lastIndexOf("pending"));
      expect(of("addresses").at(-1)).toMatchObject({
        block: { hash: whole.block.hash },
        movements: [{ txid, coinbase: false, ...moved }],
      });

      await until(() => expect(of("mined")).toHaveLength(1));
      const mined = of<MinedEvent>("mined")[0]!;
      expect(mined.block.hash).toBe(whole.block.hash);
      expect(mined.transactions!.map((t) => t.txid).sort()).toEqual([...whole.block.txids].sort());

      await swaps.upsert([transfer(50)]);
      await until(() => expect(of("swap")).toHaveLength(1));
      await swaps.upsert([transfer(50)]);
      await swaps.upsert([transfer(50, { zecAmountZat: 777 })]);
      await until(() => expect(of("swap")).toHaveLength(2));
      expect(of<SwapEvent>("swap").map((s) => [s.id, s.revised, s.zecAmountZat])).toEqual([
        ["near-intents-50", false, 1_050],
        ["near-intents-50", true, 777],
      ]);
    } finally {
      clearInterval(poll);
      socket.terminate();
    }
  }, 90_000);
});
