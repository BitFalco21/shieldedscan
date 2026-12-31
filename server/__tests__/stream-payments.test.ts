import { describe, expect, it, vi } from "vitest";
import {
  MAX_PENDING_TOLD,
  PAYMENTS_STALE_SEC,
  PendingPayments,
  UNREAD_AFTER_SEC,
  type HeldRow,
} from "../stream/payments";
import { PendingWorld } from "./support/pending-world";
import { watchSpan } from "./support/stream-chain";
import { FakeIndex, Server, T, Wallet } from "./support/watching-wallet";

/** What is pending for a watched address: case by case, then in random histories. */

function start(addresses = ["mine"]) {
  const index = new FakeIndex();
  const world = new PendingWorld(index);
  for (let i = 0; i < 3; i += 1) world.mine([]);
  world.poll();
  world.follow();
  const server = new Server(index, "run");
  server.readMovements();
  const wallet = new Wallet(index, server, addresses);
  world.readPayments(server);
  wallet.connect();
  /** A second passes, and everyone catches up. */
  const settle = () => {
    world.now += 1;
    world.poll();
    world.storeBodies();
    world.follow();
    server.readBlocks();
    server.readMovements();
    world.readPayments(server);
  };
  const listed = () => wallet.pending!.transactions!.map((t) => t.txid);
  const lists = () => wallet.of("pending").length;
  return { index, world, server, wallet, settle, listed, lists };
}

describe("what is pending for a watched address", () => {
  it("is told at once, also when it is nothing, and only when it changes", () => {
    const s = start();
    expect(s.wallet.pending).toEqual({ asOf: T, unread: 0, transactions: [], omitted: [] });
    s.world.send([], [[0, "other", 4]]);
    s.settle();
    expect(s.lists()).toBe(1);
    const txid = s.world.send(
      [],
      [
        [0, "mine", 5],
        [1, "mine", 6],
        [2, "other", 7],
      ],
    );
    s.settle();
    s.settle();
    expect(s.lists()).toBe(2);
    expect(s.wallet.pending!.transactions).toEqual([
      {
        txid,
        seenAt: T + 2,
        leftAt: null,
        unresolvedInputs: 0,
        movements: [{ address: "mine", receivedZat: 11, sentZat: 0 }],
      },
    ]);
  });

  it("counts what is spent, from a mined output or one pending itself", () => {
    const s = start();
    const first = s.world.send([], [[0, "mine", 50]]);
    s.world.mine([first]);
    s.settle();
    const spend = s.world.send(
      [[first, 0]],
      [
        [0, "other", 20],
        [1, "mine", 30],
      ],
    );
    const chained = s.world.send([[spend, 1]], [[0, "other", 30]]);
    s.settle();
    const movements = s.wallet.pending!.transactions!.map((t) => [t.txid, t.movements[0]]);
    expect(movements).toEqual([
      [spend, { address: "mine", receivedZat: 30, sentZat: 50 }],
      [chained, { address: "mine", receivedZat: 0, sentZat: 30 }],
    ]);
  });

  it("stays listed while it is being mined, and gives way to its block", () => {
    const s = start();
    const txid = s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.mine([txid]);
    s.world.now += 1;
    s.world.poll();
    s.world.readPayments(s.server);
    expect(s.wallet.pending!.transactions).toMatchObject([{ txid, leftAt: T + 2 }]);
    // Indexed, but the stream has not read the block yet.
    s.world.follow();
    s.world.now += 5;
    s.world.poll();
    s.world.readPayments(s.server);
    expect(s.listed()).toEqual([txid]);
    s.server.readBlocks();
    expect(s.listed()).toEqual([txid]);
    s.server.readMovements();
    expect(s.listed()).toEqual([]);
    expect(s.wallet.messages.slice(-2).map((m) => m.event)).toEqual(["addresses", "pending"]);
    expect([...s.wallet.held.values()]).toMatchObject([{ txids: [txid] }]);
  });

  it("is not listed again when our node is no longer watched and its block is long past", () => {
    const s = start();
    const txid = s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.mine([txid]);
    s.world.follow(); // the recorder never notices
    for (let i = 0; i < 120; i += 1) s.world.mine([]);
    s.world.follow();
    s.server.readBlocks();
    s.server.readMovements();
    s.world.readPayments(s.server);
    expect(s.listed()).toEqual([]);
  });

  it("is let go of once no block took it, but not before our node was asked again", () => {
    const s = start();
    const txid = s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.now += 1;
    s.world.drop(txid);
    s.world.poll();
    s.world.mine([]);
    s.world.follow();
    s.server.readBlocks();
    s.server.readMovements();
    s.world.readPayments(s.server);
    expect(s.listed()).toEqual([txid]);
    s.settle();
    expect(s.listed()).toEqual([]);
  });

  it("goes back from a block that is undone to the list, with no moment in neither", () => {
    const s = start();
    const txid = s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.mine([txid]);
    s.settle();
    expect(s.listed()).toEqual([]);
    s.world.undo(1);
    s.world.mine([]);
    s.world.mine([]);
    s.world.now += 1;
    s.world.follow();
    s.server.readBlocks();
    s.server.readMovements();
    expect(s.listed()).toEqual([txid]);
    s.world.readPayments(s.server);
    expect(s.listed()).toEqual([txid]);
    s.settle();
    s.settle();
    expect(s.wallet.pending!.transactions).toMatchObject([{ txid, leftAt: null }]);
  });

  it("follows each `watching`, and nothing follows an empty list", () => {
    const s = start();
    s.world.send([], [[0, "new", 5]]);
    s.settle();
    s.wallet.addresses = ["mine", "new"];
    s.wallet.watch();
    expect(s.wallet.messages.slice(-2).map((m) => m.event)).toEqual(["watching", "pending"]);
    expect(s.listed()).toHaveLength(1);
    s.wallet.addresses = [];
    s.wallet.watch();
    s.settle();
    expect(s.wallet.messages.at(-1)!.event).toBe("watching");
  });

  it("does not say that nothing is pending before it has looked", () => {
    const index = new FakeIndex();
    const world = new PendingWorld(index);
    world.mine([]);
    world.follow();
    const txid = world.send([], [[0, "mine", 5]]);
    world.poll();
    world.storeBodies();
    const server = new Server(index, "run");
    server.readMovements();
    const wallet = new Wallet(index, server, ["mine"]);
    wallet.connect();
    expect(wallet.pending).toBeNull();
    world.readPayments(server, 0);
    expect(wallet.pending).toBeNull();
    world.readPayments(server);
    expect(wallet.pending!.transactions).toMatchObject([{ txid }]);
  });

  it("says that it cannot tell while nobody watches our node, or our reads fail", () => {
    const s = start();
    s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.watching = false;
    s.world.now += PAYMENTS_STALE_SEC + 1;
    s.world.readPayments(s.server);
    expect(s.wallet.pending).toMatchObject({ transactions: null, reason: "not-watching" });
    s.world.watching = true;
    s.settle();
    expect(s.listed()).toHaveLength(1);
    s.server.payments.tick(s.world.now + PAYMENTS_STALE_SEC + 1);
    s.server.clients.sendAll();
    expect(s.wallet.pending).toMatchObject({ transactions: null, reason: "read-failed" });
  });

  it("counts what it could not read, and tells when there is any", () => {
    const s = start();
    s.world.send([], [[0, "mine", 5]]);
    s.world.poll(); // its body never comes
    s.world.readPayments(s.server);
    expect(s.wallet.pending).toMatchObject({ unread: 0, transactions: [] });
    s.world.now += UNREAD_AFTER_SEC + 1;
    s.world.poll();
    s.world.readPayments(s.server);
    expect(s.wallet.pending).toMatchObject({ unread: 1, transactions: [] });
    s.world.storeBodies();
    s.world.readPayments(s.server);
    expect(s.wallet.pending).toMatchObject({ unread: 0, transactions: [{}] });
  });

  it("leaves out and names only the address with too much pending", () => {
    const s = start(["flooded", "mine"]);
    s.world.send([], [[0, "mine", 5]]);
    for (let i = 0; i <= MAX_PENDING_TOLD; i += 1) s.world.send([], [[0, "flooded", 1]]);
    s.settle();
    expect(s.listed()).toHaveLength(1);
    expect(s.wallet.pending!.omitted).toEqual([
      { address: "flooded", transactions: MAX_PENDING_TOLD + 1 },
    ]);
  });

  it("is listed only once every output it spends was asked about", () => {
    const s = start();
    const parents = [1, 2, 3].map((n) => s.world.send([], [[0, "mine", n]]));
    s.world.mine(parents);
    s.settle();
    s.world.send(
      parents.map((txid) => [txid, 0]),
      [[0, "mine", 5]],
    );
    s.world.now += 1;
    s.world.poll();
    s.world.storeBodies();
    // Two outputs a statement: the first round learns of two of its three inputs.
    s.world.readPayments(s.server, 1);
    expect(s.listed()).toEqual([]);
    s.world.readPayments(s.server);
    expect(s.wallet.pending!.transactions).toMatchObject([
      { unresolvedInputs: 0, movements: [{ receivedZat: 5, sentZat: 6 }] },
    ]);
  });

  it("is never listed as pending while its block, already announced, is still to be read", () => {
    const s = start();
    const txid = s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.mine([txid]);
    s.world.follow();
    s.server.readBlocks();
    // One that comes now reads its addresses up to `after`, and finds the payment there.
    const late = new Wallet(s.index, s.server, ["mine"]);
    late.connect();
    expect([...late.held.values()]).toMatchObject([{ txids: [txid] }]);
    expect(late.pending).toBeNull();
    s.server.readMovements();
    expect(late.pending!.transactions).toEqual([]);
  });

  it("is over once its own block was told, though nothing of it is known there", () => {
    const s = start();
    const txid = s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.mine([txid]);
    s.world.follow();
    const block = s.index.chain.at(-1)!;
    s.index.movements.set(block.hash, { movements: [], unresolvedInputs: 1 });
    s.server.readBlocks();
    s.server.readMovements();
    s.world.readPayments(s.server);
    expect(s.listed()).toEqual([]);
  });

  it("asks last about one whose read failed, and does not wait for it for ever", () => {
    const s = start();
    const parents = [1, 2].map((n) => s.world.send([], [[0, "mine", n]]));
    s.world.mine(parents);
    s.settle();
    const [good, bad] = parents.map((txid) => s.world.send([[txid, 0]], [[0, "mine", 5]]));
    s.world.now += 1;
    s.world.poll();
    s.world.storeBodies();
    const { payments, clients } = s.server;
    for (let round = 0; round < 2; round += 1) {
      payments.onRead(s.world.held(), s.world.now);
      for (const txid of payments.toLoad(9)) payments.onLoaded(txid, s.world.txs.get(txid)!);
      // Time for one statement a round: the newest first, until its read fails.
      const asked = payments.toResolve(9)!;
      expect(asked.txid).toBe(round === 0 ? bad : good);
      if (asked.txid === bad) payments.onFailed([bad!]);
      else payments.onResolved(asked, s.world.owners(asked.outputs));
      payments.roundDone(false, s.world.now);
    }
    clients.sendAll();
    expect(s.listed()).toEqual([good]);
  });

  it("reads one whose read failed alone, not with others that would fail with it", () => {
    const s = start();
    const [a, b, c] = [1, 2, 3].map((n) => s.world.send([], [[0, "mine", n]]));
    s.world.now += 1;
    s.world.poll();
    s.world.storeBodies();
    const { payments } = s.server;
    payments.onRead(s.world.held(), s.world.now);
    expect(payments.toLoad(2)).toEqual([b, c]);
    payments.onFailed([b!, c!]);
    payments.onRead(s.world.held(), s.world.now);
    expect([payments.toLoad(2), payments.toLoad(2), payments.toLoad(2)]).toEqual([[a], [c], [b]]);
    expect(payments.toLoad(2)).toEqual([]);
  });

  it("is said to be unknown even while a block cannot be read", () => {
    const s = start();
    s.world.send([], [[0, "mine", 5]]);
    s.settle();
    s.world.mine([]);
    s.world.follow();
    s.server.readBlocks();
    s.server.payments.tick(s.world.now + PAYMENTS_STALE_SEC + 1);
    s.server.clients.sendAll();
    expect(s.wallet.pending).toMatchObject({ transactions: null, reason: "read-failed" });
    s.server.readMovements();
    s.settle();
    expect(s.listed()).toHaveLength(1);
  });

  it("is vouched for in a heartbeat only while the list told is the current one", () => {
    const s = start();
    const beat = () => {
      let said: unknown;
      s.server.clients.heartbeat((_, watching) => ({ said: (said = watching) }));
      return said;
    };
    expect(beat()).toEqual({ addresses: true, pending: true });
    // A block announced and not read: a list may be owed.
    s.world.mine([]);
    s.world.follow();
    s.server.readBlocks();
    expect(beat()).toEqual({ addresses: true, pending: false });
    s.server.readMovements();
    expect(beat()).toEqual({ addresses: true, pending: true });
  });

  it("does not repeat a long list each second", () => {
    vi.useFakeTimers({ now: T * 1_000 });
    try {
      const s = start();
      for (let i = 0; i < 40; i += 1) s.world.send([], [[0, "mine", 1]]);
      s.settle();
      expect(s.listed()).toHaveLength(40);
      s.world.send([], [[0, "mine", 1]]);
      vi.advanceTimersByTime(1_000);
      s.settle();
      expect(s.listed()).toHaveLength(40);
      vi.advanceTimersByTime(1_000);
      s.server.clients.sendAll();
      expect(s.listed()).toHaveLength(41);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds no more inputs and outputs than it may, and says that it did not read the rest", () => {
    const payments = new PendingPayments(T, 5);
    const row = (txid: string): HeldRow => ({
      txid,
      firstSeen: T,
      goneAt: null,
      stored: true,
      minedHeight: null,
      minedHash: null,
      goneBlockAt: null,
    });
    const span = watchSpan({ lastPollAt: T });
    payments.onRead({ span, rows: [row("a"), row("b")] }, T);
    for (const txid of payments.toLoad(9)) {
      payments.onLoaded(txid, { spends: [], pays: [0, 1, 2].map((n) => [n, "mine", 1]) });
    }
    payments.roundDone(true, T);
    expect(payments.listFor(new Map([["mine", "mine"]])).transactions).toHaveLength(1);
    payments.tick(T + UNREAD_AFTER_SEC + 1);
    expect(payments.state.unread).toBe(1);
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

/** One history; resolves to how often a payment was seen to change places. */
function history(seed: number): { mined: number; undone: number; dropped: number } {
  const pick = random(seed);
  const s = start();
  const { world, server, wallet } = s;
  const met = { mined: 0, undone: 0, dropped: 0 };
  const touches = (txid: string) => world.movementsOf(txid).some((m) => m.key === "mine");
  /** Told as pending once, and not dropped by the node since. */
  const promised = new Set<string>();
  const mineSome = () => world.mine([...world.mempool].filter(() => pick(3) > 0));

  const act = () => {
    const what = pick(9);
    if (what <= 3) {
      const outputs = [...world.txs].flatMap(([txid, { pays }]) =>
        pays.map(([n]) => ({ txid, n })),
      );
      const live = outputs.filter(
        ({ txid }) => world.mempool.has(txid) || world.chain.some((b) => b.txids.includes(txid)),
      );
      const spent = pick(2) === 0 ? live[pick(Math.max(1, live.length))] : undefined;
      const to = () => (["mine", "other", null] as const)[pick(3)]!;
      world.send(spent ? [[spent.txid, spent.n]] : [], [
        [0, to(), 1 + pick(9)],
        [1, to(), 1 + pick(9)],
      ]);
    } else if (what <= 5) {
      mineSome();
      met.mined += 1;
    } else if (what === 6 && world.chain.length > 6) {
      const deep = 1 + pick(3);
      world.undo(deep);
      for (let i = pick(2); i <= deep; i += 1) mineSome();
      met.undone += 1;
    } else if (what === 7 && world.mempool.size > 0) {
      world.drop([...world.mempool][pick(world.mempool.size)]!);
      met.dropped += 1;
    }
  };
  const lives = (txid: string) =>
    world.mempool.has(txid) || world.chain.some((b) => b.txids.includes(txid));

  for (let step = 0; step < 80; step += 1) {
    if (pick(3) > 0) world.now += 1;
    const what = pick(13);
    if (what <= 3) act();
    else if (what === 4) world.poll(pick(2) ? act : undefined);
    else if (what === 5) world.storeBodies(pick(3));
    else if (what === 6) world.follow(pick(4));
    else if (what === 7) server.readBlocks();
    else if (what === 8) server.readMovements(1 + pick(3));
    else if (what === 9) world.readPayments(server, pick(4));
    else if (what === 10) wallet.connection.reading = false;
    else if (what === 12) {
      wallet.connection.destroy();
      wallet.connect(server, pick(2) === 0);
    } else wallet.connection.resume();

    const at = `seed ${seed} step ${step}`;
    // Between a `reorg` and the blocks that follow it, the list is still to come.
    const toldAll = wallet.told === wallet.chain.at(-1)?.height;
    if (toldAll && wallet.connection.reading && wallet.pending?.transactions) {
      const pending = new Set(wallet.pending.transactions.map((t) => t.txid));
      const mined = new Set([...wallet.held.values()].flatMap((b) => b.txids));
      for (const txid of pending) expect(mined.has(txid), `${at}: ${txid} is in both`).toBe(false);
      for (const txid of promised) {
        if (!lives(txid)) promised.delete(txid);
        else
          expect(pending.has(txid) || mined.has(txid), `${at}: ${txid} is in neither`).toBe(true);
      }
      for (const txid of pending) if (lives(txid)) promised.add(txid);
    }

    if (step % 20 === 19) {
      wallet.connection.resume();
      s.settle();
      world.mine([]);
      for (let i = 0; i < 3; i += 1) s.settle();
      const truth = [...world.mempool].filter(touches).sort();
      expect(s.listed().sort(), at).toEqual(truth);
      for (const { txid, movements } of wallet.pending!.transactions!) {
        const { receivedZat, sentZat } = world.movementsOf(txid).find((m) => m.key === "mine")!;
        expect(movements, at).toEqual([{ address: "mine", receivedZat, sentZat }]);
      }
      expect(new Map(wallet.held), at).toEqual(wallet.truth());
    }
  }
  return met;
}

describe("in any history", () => {
  it("a payment told is pending or mined until our node drops it, and the list ends up exact", () => {
    const met = { mined: 0, undone: 0, dropped: 0 };
    for (let seed = 1; seed <= 1_500; seed += 1) {
      const one = history(seed);
      for (const key of Object.keys(met) as (keyof typeof met)[]) met[key] += one[key];
    }
    for (const count of Object.values(met)) expect(count).toBeGreaterThan(500);
  }, 60_000);
});
