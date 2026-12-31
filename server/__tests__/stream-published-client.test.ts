import { describe, expect, it } from "vitest";
import type { Client } from "../stream/clients";
import { channelSet } from "../stream/event-log";
import { WEBSOCKET } from "../stream/format";
import type { Movement } from "../stream/movements";
import { DecodeBudget, parseWatch } from "../stream/watch-command";
import { MAX_TOLD } from "../stream/watcher";
import { linesHeld, startPublished, type PublishedState } from "./support/published-client";
import { PendingWorld } from "./support/pending-world";
import { FakeConnection, FakeIndex, Server, T } from "./support/watching-wallet";

/**
 * The client of `/api-docs`, as published, through hundreds of random histories: reorgs, blocks that
 * come back, a slow reader, lost connections, our restarts, blocks with more than one message may hold,
 * and reads of the index that take their time, page by page, while all of that goes on.
 */

/** Valid addresses, for the service reads them like any other. */
const MINE = "t1SqwRAAdSig6dE4EBPLonAait219VmkUjP";
const ALSO = "t3Vz22vK5z2LcKEdg16Yv4FFneEL1zg9ojd";
const PAGE = 90;

type Answer = "whole" | "refused" | "cut off";

class Browser {
  /** Requests under way; each is answered from the index as it is at that moment. */
  readonly requests: { url: string; answer: (how: Answer) => void }[] = [];
  readonly state: () => PublishedState;
  readonly errors: unknown[] = [];
  readonly asked: unknown[] = [];
  connection: FakeConnection | null = null;
  pages = 0;
  #timers: (() => void)[] = [];
  #socket: FakeSocket | null = null;
  #client: Client | null = null;
  #server!: Server;

  constructor(private readonly index: FakeIndex) {
    const opened = (socket: FakeSocket) => (this.#socket = socket);
    const send = (text: string) => this.#onSent(text);
    class Socket extends FakeSocket {
      constructor(url: URL) {
        super(url, send);
        opened(this);
      }
    }
    this.state = startPublished([MINE, ALSO], {
      WebSocket: Socket,
      fetch: (url) =>
        new Promise((resolve) =>
          this.requests.push({
            url,
            answer: (how) => {
              const page = this.#page(url);
              const json = () =>
                how === "cut off" ? Promise.reject(new Error(how)) : Promise.resolve(page);
              resolve({ ok: how !== "refused", json });
            },
          }),
        ),
      setTimeout: (run) => this.#timers.push(run),
      setInterval: () => 0,
      clearInterval: () => undefined,
      console: { log: () => undefined, error: (...words) => this.errors.push(words) },
    });
  }

  runTimers(): void {
    for (const run of this.#timers.splice(0)) run();
  }

  get connected(): boolean {
    return this.connection !== null && !this.connection.ended;
  }

  /** The server takes the socket the client opened, or opens again now that its wait is over. */
  connect(server: Server, withId: boolean): void {
    this.runTimers();
    const socket = this.#socket!;
    this.#server = server;
    const { log, feed, clients } = server;
    const both = channelSet(["blocks", "mempool"]);
    const lastId = withId ? socket.lastEventId : null;
    const resume = lastId === null ? null : log.resume(lastId, both);
    const resumed = resume !== null && "position" in resume;
    const position = resumed ? resume.position : log.last;
    const connection = new FakeConnection((data) => socket.onmessage({ data }));
    this.connection = connection;
    const hello = feed.hello(both.channels, position, resumed, T);
    // The client asks at once, before it is registered here: held until then.
    const early: string[] = [];
    this.#client = null;
    this.#early = early;
    connection.write([WEBSOCKET.frame("hello", JSON.stringify(hello), log.idAt(position, both))]);
    this.#client = clients.add(connection, "203.0.113.7", both, position, false, T);
    for (const text of early) this.#onSent(text);
  }
  #early: string[] = [];

  #onSent(text: string): void {
    if (this.#client === null) return void this.#early.push(text);
    this.asked.push(JSON.parse(text));
    const { watcher } = this.#client;
    expect(watcher.ask(parseWatch(text, watcher.names, new DecodeBudget(() => T)))).toBe(true);
    this.#server.clients.send(this.#client);
  }

  /** One message of our own making. */
  receive(event: string, data: unknown): void {
    this.#socket!.onmessage({ data: JSON.stringify({ event, data }) });
  }

  disconnect(): void {
    this.connection!.destroy();
    this.#socket!.onclose();
  }

  /** What `/v1/addresses/{address}/transactions` answers, newest first, by a cursor that is a height. */
  #page(url: string) {
    this.pages += 1;
    const { pathname, searchParams } = new URL(url);
    const address = pathname.split("/")[3]!;
    const [below, skip] = (searchParams.get("before") ?? "999999.0").split(".").map(Number);
    const rows = this.index.chain
      .toReversed()
      .filter((b) => b.height <= below!)
      .flatMap(({ height, hash }) =>
        this.index.movements
          .get(hash)!
          .movements.filter((m) => m.key === address)
          .map(({ txid }, i) => ({ txid, blockHeight: height, blockHash: hash, i })),
      )
      .filter((row) => row.blockHeight < below! || row.i >= skip!);
    const items = rows.slice(0, PAGE);
    const last = items.at(-1);
    const nextCursor = rows.length > PAGE ? `${last!.blockHeight}.${last!.i + 1}` : null;
    return { items, nextCursor };
  }

  /** Answers one request, if there is one, and lets the client act on it. */
  async answer(which = 0, how: Answer = "whole"): Promise<void> {
    this.requests.splice(which % Math.max(1, this.requests.length), 1)[0]?.answer(how);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

class FakeSocket {
  onmessage: (message: { data: string }) => void = () => undefined;
  onclose: () => void = () => undefined;
  readonly readyState = 1;
  readonly lastEventId: string | null;

  constructor(
    url: URL,
    readonly send: (text: string) => void,
  ) {
    this.lastEventId = url.searchParams.get("lastEventId");
  }
  close(): void {}
}

/** A small generator with a seed, so that a failure can be run again. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return (state >> 8) % below;
  };
}

const move = (key: string, txid: string): Movement => ({
  key,
  txid,
  coinbase: false,
  receivedZat: 5,
  sentZat: 0,
});
/** As long as a real hash, which is all that a `watch` may continue from. */
const hashOf = (n: number) => n.toString(16).padStart(64, "0");

const truth = (index: FakeIndex): string[] =>
  index.chain
    .flatMap(({ height, hash }) =>
      index.movements
        .get(hash)!
        .movements.filter((m) => m.key !== "other")
        .map((m) => `${height} ${hash} ${m.key} ${m.txid}`),
    )
    .sort();

/** One history. Resolves to how much of the unusual it met. */
async function history(seed: number) {
  const pick = random(seed);
  const index = new FakeIndex();
  const removed: ReturnType<typeof index.chain.slice> = [];
  let made = 0;
  let full = 0;
  const extend = () => {
    const key = [MINE, ALSO, "other"][pick(3)]!;
    const hash = hashOf((made += 1));
    const many = pick(25) === 0 && key !== "other";
    if (many) full += 1;
    const count = many ? MAX_TOLD + 1 : pick(2);
    index.add(
      hash,
      Array.from({ length: count }, (_, i) => move(key, `${made}-${i}`)),
    );
  };
  for (let i = 0; i < 95 + pick(20); i += 1) extend();
  let run = 0;
  let readSince = false;
  let server = new Server(index, `run${run}`, pick(4) === 0 ? 12 : undefined);
  const browser = new Browser(index);
  browser.connect(server, true);

  for (let step = 0; step < 60; step += 1) {
    const action = pick(16);
    if (action <= 2) for (let i = pick(3); i >= 0; i -= 1) extend();
    else if (action <= 4) removed.push(...index.chain.splice(-1 - pick(3)));
    else if (action === 5) {
      // Blocks that were undone come back as they were, on the parent they had. Undone and back between
      // two reads of ours, a second apart unless our database fails, is a reorg we cannot announce, which
      // `hello` says; a list paged just then is the one thing it could spoil, so it is left out here.
      if (readSince) server.readBlocks();
      readSince = false;
      for (let back = true; back;) {
        const tip = index.chain.at(-1)!;
        const block = removed.findLast((b) => b.prevHash === tip.hash);
        if (block) index.restore(block);
        back = block !== undefined && pick(2) === 0;
      }
    } else if (action === 6) server.readMovements(pick(3));
    else if (action === 7 && browser.connected) browser.connection!.reading = false;
    else if (action === 8 && browser.connected) browser.connection!.resume();
    else if (action === 9 && browser.connected) browser.disconnect();
    else if (action === 10 && !browser.connected) browser.connect(server, pick(3) > 0);
    else if (action === 11 && pick(4) === 0) {
      if (browser.connected) browser.disconnect();
      server = new Server(index, `run${(run += 1)}`);
    } else if (action >= 12) {
      await browser.answer(pick(4), (["refused", "cut off"] as const)[pick(8)] ?? "whole");
      readSince = true;
    }
    if (pick(2)) {
      server.readBlocks();
      readSince = false;
    }

    if (step % 12 === 11) {
      if (!browser.connected) browser.connect(server, pick(3) > 0);
      browser.connection!.resume();
      server.readBlocks();
      server.readMovements();
      server.clients.sendAll();
      while (browser.state().reads.size > 0) {
        await browser.answer(pick(4));
        browser.runTimers();
      }
      const at = `seed ${seed} step ${step}`;
      expect(browser.state().told, at).toBe(index.chain.at(-1)!.height);
      expect(linesHeld(browser.state()), at).toEqual(truth(index));
    }
  }
  expect(browser.errors).toEqual([]);
  return { full, pages: browser.pages };
}

/** Each lost a movement once: a list was being paged when the connection ended and the chain changed twice. */
const FOUND = [766, 2_856, 3_307, 7_404, 8_333, 10_747];

describe("the published client", () => {
  it("holds what the chain holds in the histories that once broke it", async () => {
    for (const seed of FOUND) await history(seed);
  });

  it("starts a list again that it read while it was away", async () => {
    const index = new FakeIndex();
    index.add(hashOf(1));
    index.add(hashOf(2), [move(MINE, "t")]);
    const server = new Server(index, "run");
    server.readMovements();
    const browser = new Browser(index);
    browser.connect(server, true);
    browser.disconnect();
    // The index is on another branch while the list is read, and back when the client is.
    const block = index.chain.pop()!;
    index.add(hashOf(9));
    for (let i = 0; i < 4; i += 1) await browser.answer();
    index.chain.pop();
    index.restore(block);
    browser.connect(server, false);
    while (browser.state().reads.size > 0) await browser.answer();
    expect(linesHeld(browser.state())).toEqual(truth(index));
  });

  it("takes nothing from a branch it has not heard of", async () => {
    const index = new FakeIndex();
    for (let i = 1; i <= 3; i += 1) index.add(hashOf(i));
    const server = new Server(index, "run");
    server.readMovements();
    const browser = new Browser(index);
    browser.connect(server, true);
    index.chain.pop();
    index.add(hashOf(9), [move(MINE, "t")]);
    while (browser.state().reads.size > 0) await browser.answer();
    expect(linesHeld(browser.state())).toEqual([]);
    server.readBlocks();
    server.readMovements();
    expect(linesHeld(browser.state())).toEqual(truth(index));
  });

  it("claims no place when it is cut off right after a reset", () => {
    const index = new FakeIndex();
    for (let i = 1; i <= 3; i += 1) index.add(hashOf(i));
    const server = new Server(index, "run");
    server.readMovements();
    const browser = new Browser(index);
    browser.connect(server, true);
    expect(browser.state().told).toBe(102);
    const blocks = [4, 3, 2, 1].map((i) => ({ height: 99 + i, hash: hashOf(i) }));
    browser.receive("reset", { blocks });
    browser.disconnect();
    index.add(hashOf(4));
    server.readBlocks();
    server.readMovements();
    browser.connect(server, false);
    expect(browser.asked.at(-1)).not.toHaveProperty("after");
  });

  it("knows what is pending while it is connected, and says so when it does not", async () => {
    for (let seed = 1; seed <= 150; seed += 1) {
      const pick = random(seed);
      const index = new FakeIndex();
      const world = new PendingWorld(index);
      for (let i = 0; i < 4; i += 1) world.mine([]);
      world.follow();
      const server = new Server(index, "run");
      const browser = new Browser(index);
      const round = () => {
        world.now += 1;
        world.poll();
        world.storeBodies();
        world.follow();
        server.readBlocks();
        server.readMovements();
        world.readPayments(server);
      };
      round();
      browser.connect(server, true);
      for (let step = 0; step < 40; step += 1) {
        const action = pick(8);
        if (action <= 2) world.send([], [[0, [MINE, ALSO, "other"][pick(3)]!, 1 + pick(9)]]);
        else if (action === 3) world.mine([...world.mempool].filter(() => pick(2) === 0));
        else if (action === 4 && world.chain.length > 8) {
          world.undo(2);
          for (let i = 0; i < 3; i += 1) world.mine([]);
        } else if (action === 5 && world.mempool.size > 0) {
          world.drop([...world.mempool][pick(world.mempool.size)]!);
        } else if (action === 6 && browser.connected) {
          browser.disconnect();
          expect(browser.state().pending).toBeNull();
        }
        if (pick(2) === 0) round();
        if (step % 10 !== 9) continue;
        if (!browser.connected) browser.connect(server, pick(2) === 0);
        round();
        world.mine([]);
        round();
        round();
        const ours = [...world.mempool].filter((txid) =>
          world.movementsOf(txid).some((m) => m.key !== "other"),
        );
        const { pending } = browser.state();
        expect(pending?.map((t) => t.txid).sort(), `seed ${seed}`).toEqual(ours.sort());
      }
    }
  });

  it.each([0, 1, 2, 3])(
    "holds exactly what the chain holds, whatever happens and in any order (%i)",
    async (part) => {
      let full = 0;
      let pages = 0;
      for (let seed = 1 + part; seed <= 300; seed += 4) {
        const met = await history(seed);
        full += met.full;
        pages += met.pages;
      }
      expect(full).toBeGreaterThan(75);
      expect(pages).toBeGreaterThan(300);
    },
    30_000,
  );
});
