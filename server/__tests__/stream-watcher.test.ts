import { describe, expect, it } from "vitest";
import type { AddressesEvent, WatchingEvent } from "../stream/events";
import type { Movement } from "../stream/movements";
import { MAX_TOLD } from "../stream/watcher";
import { FakeIndex, Server, Wallet } from "./support/watching-wallet";

/** Watching addresses, case by case; `stream-published-client.test.ts` mixes the cases at random. */

const move = (key: string, txid: string, over: Partial<Movement> = {}): Movement => ({
  key,
  txid,
  coinbase: false,
  receivedZat: 5,
  sentZat: 0,
  ...over,
});

/** Blocks 100 to 102, and a wallet that watches `mine` from the newest of them. */
function start() {
  const index = new FakeIndex();
  for (const hash of ["a100", "a101", "a102"]) index.add(hash);
  const server = new Server(index, "run");
  server.readMovements();
  const wallet = new Wallet(index, server, ["mine"]);
  wallet.connect();
  const mark = wallet.messages.length;
  const news = () => wallet.messages.slice(mark).map((m) => m.event);
  const read = () => {
    server.readBlocks();
    server.readMovements();
  };
  return { index, server, wallet, news, read };
}

describe("a watched address", () => {
  it("is told of every block, with its movements or with none", () => {
    const { index, wallet, read, news } = start();
    index.add("a103", [move("mine", "t1", { sentZat: 9 }), move("other", "t2")]);
    index.add("a104", [move("other", "t3")]);
    read();
    // The blocks themselves first.
    expect(news()).toEqual(["block", "block", "addresses", "addresses"]);
    expect(wallet.of<AddressesEvent>("addresses")).toEqual([
      {
        block: { height: 103, hash: "a103", timestamp: index.chain[3]!.timestamp },
        movements: [{ address: "mine", txid: "t1", coinbase: false, receivedZat: 5, sentZat: 9 }],
        unresolvedInputs: 0,
      },
      expect.objectContaining({ movements: [] }),
    ]);
  });

  it("waits for a block's movements without holding back the block", () => {
    const { index, server, news } = start();
    index.add("a103", [move("mine", "t1")]);
    server.readBlocks();
    expect(news()).toEqual(["block"]);
    server.readMovements();
    expect(news()).toEqual(["block", "addresses"]);
  });

  it("is told that nothing was continued when it names no block", () => {
    const { wallet } = start();
    expect(wallet.of<WatchingEvent>("watching")).toEqual([
      { addresses: 1, after: { height: 102, hash: "a102" }, resumed: false },
    ]);
  });

  it("goes on from where it was when its list changes, though it is behind", () => {
    const { index, server, wallet } = start();
    index.add("a103", [move("mine", "t1"), move("new", "t2")]);
    server.readBlocks();
    wallet.addresses = ["mine", "new"];
    wallet.watch();
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toEqual({
      addresses: 2,
      after: { height: 102, hash: "a102" },
      resumed: true,
    });
    server.readMovements();
    expect(wallet.held.get("a103")?.txids).toEqual(["t1", "t2"]);
  });

  it("is not told that it continued after it had stopped watching", () => {
    const { index, wallet, read } = start();
    wallet.addresses = [];
    wallet.watch();
    index.add("a103", [move("mine", "t1")]);
    read();
    wallet.addresses = ["mine"];
    wallet.watch();
    expect(wallet.of<AddressesEvent>("addresses")).toEqual([]);
    expect(wallet.of<WatchingEvent>("watching").at(-1)?.resumed).toBe(false);
  });

  it("is told again of a block that was undone and came back", () => {
    const { index, server, wallet, read } = start();
    index.add("a103", [move("mine", "t1")]);
    read();
    const block = index.chain.pop()!;
    read();
    expect(wallet.held.size).toBe(0);
    index.restore(block);
    read();
    expect(wallet.held.get("a103")?.txids).toEqual(["t1"]);

    // The same while the client takes nothing, so that all of it arrives in one piece.
    wallet.connection.reading = false;
    server.clients.sendAll();
    index.chain.pop();
    index.add("b103");
    read();
    index.chain.pop();
    index.restore(block);
    read();
    wallet.connection.resume();
    expect(wallet.held.get("a103")?.txids).toEqual(["t1"]);
  });

  it("is told again when that happened between two connections", () => {
    const { index, wallet, read } = start();
    index.add("a103", [move("mine", "t1")]);
    read();
    wallet.connection.destroy();
    const block = index.chain.pop()!;
    index.add("b103");
    read();
    index.chain.pop();
    index.restore(block);
    read();
    wallet.connect();
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toEqual({
      addresses: 1,
      after: { height: 102, hash: "a102" },
      resumed: true,
    });
    expect([...wallet.held]).toEqual([["a103", { height: 103, txids: ["t1"] }]]);
  });

  it("drops what an undone block did, though no reorg was heard of", () => {
    const { index, wallet, server, read } = start();
    index.add("a103");
    index.add("a104", [move("mine", "t1")]);
    read();
    wallet.connection.destroy();
    index.chain.pop();
    index.add("b104", [move("mine", "t2")]);
    read();
    // A fresh start: no id to continue from, so no reorg is replayed.
    wallet.connect(server, false);
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toMatchObject({
      after: { hash: "a103" },
      resumed: true,
    });
    expect([...wallet.held.keys()]).toEqual(["b104"]);
  });

  it("continues over a restart of ours", () => {
    const { index, wallet } = start();
    index.add("a103", [move("mine", "t1")]);
    const next = new Server(index, "next");
    next.readMovements();
    wallet.connect(next);
    expect(wallet.of<WatchingEvent>("watching").at(-1)?.resumed).toBe(true);
    expect(wallet.held.get("a103")?.txids).toEqual(["t1"]);
  });

  it("is told so when the block it continues from is unknown, or too old", () => {
    const { index, wallet, read } = start();
    wallet.watch({ height: 102, hash: "x102" });
    expect(wallet.of<WatchingEvent>("watching").at(-1)?.resumed).toBe(false);
    for (let i = 0; i < 120; i += 1) index.add(`a${103 + i}`);
    read();
    wallet.watch({ height: 102, hash: "a102" });
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toMatchObject({
      after: { height: 222 },
      resumed: false,
    });
  });

  it("is told so by itself when blocks were skipped", () => {
    const { index, wallet, read } = start();
    for (let i = 0; i < 300; i += 1) index.add(`a${103 + i}`, [move("mine", `t${i}`)]);
    read();
    expect(wallet.of("reset")).toHaveLength(1);
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toMatchObject({ resumed: false });
    expect(wallet.held).toEqual(wallet.truth());
  });

  it("is told so when every block we hold was replaced, at heights it had been told of", () => {
    const { index, wallet, read } = start();
    index.add("a103", [move("mine", "t1")]);
    read();
    index.chain = [];
    for (let height = 100; height <= 105; height += 1) {
      index.add(`b${height}`, height === 101 ? [move("mine", "t2")] : []);
    }
    read();
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toMatchObject({
      after: { height: 105 },
      resumed: false,
    });
    expect([...wallet.held.keys()]).toEqual(["b101"]);
  });

  it("is told so when a block it had yet to hear of was let go, and never stalls", () => {
    const index = new FakeIndex();
    index.add("a100");
    const server = new Server(index, "run", 5);
    server.readMovements();
    const wallet = new Wallet(index, server, ["mine"]);
    wallet.connect();
    wallet.connection.reading = false;
    index.add("a101", []);
    server.readBlocks();
    for (let i = 2; i < 9; i += 1) {
      index.add(`a10${i}`, [move("mine", `t${i}`), move("x", `x${i}`), move("y", `y${i}`)]);
    }
    server.readBlocks();
    server.readMovements();
    expect(server.movements.nextMissing(index.chain)).toBeNull();
    wallet.connection.resume();
    expect(wallet.of<WatchingEvent>("watching").at(-1)).toMatchObject({
      after: { height: 108 },
      resumed: false,
    });
    expect(wallet.held).toEqual(wallet.truth());
  });

  it("is given which addresses to read when a block holds too much, never part of it", () => {
    const { index, wallet, server, read } = start();
    index.add(
      "a103",
      Array.from({ length: MAX_TOLD + 1 }, (_, i) => move("mine", `t${i}`)),
    );
    // The wallet of these tests cannot read again; only what is sent is of interest.
    wallet.held.clear();
    expect(read).toThrow();
    expect(server.movements.of("a103")?.size).toBe(MAX_TOLD + 1);
    expect(wallet.of<AddressesEvent>("addresses")).toEqual([
      expect.objectContaining({ movements: null, count: MAX_TOLD + 1, reread: ["mine"] }),
    ]);
  });

  it("says how many inputs of a block have no known owner", () => {
    const { index, wallet, read } = start();
    index.movements.set("a103", { movements: [], unresolvedInputs: 2 });
    index.add("a103");
    read();
    expect(wallet.of<AddressesEvent>("addresses")[0]).toMatchObject({ unresolvedInputs: 2 });
  });

  it("lets only a few commands wait for a client that takes nothing", () => {
    const { wallet, server } = start();
    wallet.connection.reading = false;
    server.clients.heartbeat(() => ({}));
    const asked = Array.from({ length: 10 }, () =>
      wallet.watcher.ask({ names: new Map(), after: null, ref: null }),
    );
    expect(asked.filter(Boolean)).toHaveLength(4);
    expect(asked[0]).toBe(true);
  });
});
