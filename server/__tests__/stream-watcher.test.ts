import { describe, expect, it } from "vitest";
import type { AddressesEvent, WatchingEvent } from "../stream/events";
import type { Movement } from "../stream/movements";
import { MAX_TOLD } from "../stream/watcher";
import { FakeIndex, Server, Wallet } from "./support/watching-wallet";

/** Watching addresses: whatever happens to the chain or the connection, no movement is missed or kept. */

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
});

/** A small generator with a seed, so that a failure can be run again. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >> 8) % below;
  };
}

describe("a wallet that follows the published rules", () => {
  it("holds exactly what the chain holds, whatever happens and in any order", () => {
    let rereads = 0;
    let steps = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const pick = random(seed);
      const index = new FakeIndex();
      const removed: ReturnType<typeof index.chain.slice> = [];
      let made = 0;
      const extend = () => {
        const key = ["mine", "also", "other"][pick(3)]!;
        const hash = `h${(made += 1)}`;
        index.add(hash, pick(2) ? [move(key, `t-${hash}`)] : []);
      };
      for (let i = 0; i < 95 + pick(20); i += 1) extend();
      let run = 0;
      let server = new Server(index, `run${run}`, pick(4) === 0 ? 12 : undefined);
      const wallet = new Wallet(index, server, ["mine"]);
      wallet.connect();
      let connected = true;

      for (let step = 0; step < 60; step += 1) {
        steps += 1;
        const action = pick(12);
        if (action <= 2) for (let i = pick(3); i >= 0; i -= 1) extend();
        else if (action <= 4) removed.push(...index.chain.splice(-1 - pick(3)));
        else if (action === 5) {
          // Blocks that were undone come back as they were, on the parent they had.
          for (let back = true; back;) {
            const tip = index.chain.at(-1)!;
            const block = removed.findLast((b) => b.prevHash === tip.hash);
            if (block) index.restore(block);
            back = block !== undefined && pick(2) === 0;
          }
        } else if (action === 6) server.readMovements(pick(3));
        else if (action === 7 && connected) wallet.connection.reading = false;
        else if (action === 8 && connected) wallet.connection.resume();
        else if (action === 9 && connected) {
          wallet.connection.destroy();
          connected = false;
        } else if (action === 10 && !connected) {
          wallet.connect(server, pick(3) > 0);
          connected = true;
        } else if (action === 11 && pick(4) === 0) {
          server = new Server(index, `run${(run += 1)}`);
          connected = false;
        }
        if (pick(2)) server.readBlocks();

        if (step % 6 === 5) {
          if (!connected) wallet.connect(server, pick(3) > 0);
          connected = true;
          wallet.connection.resume();
          server.readBlocks();
          server.readMovements();
          server.clients.sendAll();
          expect(wallet.toldBlocks().at(-1)?.hash, `seed ${seed} step ${step}`).toBe(
            index.chain.at(-1)!.hash,
          );
          expect(sorted(wallet.held), `seed ${seed} step ${step}`).toEqual(sorted(wallet.truth()));
        }
      }
      rereads += wallet.rereads;
    }
    // Continuing is the rule and starting over the exception, or this would prove nothing.
    expect(rereads).toBeLessThan(steps / 20);
  });
});

const sorted = (held: Wallet["held"]) => [...held].sort(([, a], [, b]) => a.height - b.height);
