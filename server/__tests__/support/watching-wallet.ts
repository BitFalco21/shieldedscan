import { Clients, type Client } from "../../stream/clients";
import type { Connection, EndReason } from "../../stream/connection";
import { channelSet, EventLog } from "../../stream/event-log";
import type {
  AddressesEvent,
  BlockRef,
  ChainBlock,
  HelloEvent,
  PendingEvent,
  ReorgEvent,
  ResetEvent,
  WatchingEvent,
} from "../../stream/events";
import { Feed } from "../../stream/feed";
import { WEBSOCKET } from "../../stream/format";
import { Movements, type MovementsRead } from "../../stream/movements";
import { PendingPayments } from "../../stream/payments";
import { watchSpan } from "./stream-chain";

/** The stream without its sockets, and a client that does what `/api-docs` tells one to do. */

export const T = 1_798_000_000;

/** What the follower's database holds: any block ever seen, and which of them are the chain. */
export class FakeIndex {
  chain: ChainBlock[] = [];
  readonly movements = new Map<string, MovementsRead>();

  add(hash: string, movements: MovementsRead["movements"] = []): void {
    const parent = this.chain.at(-1);
    const height = (parent?.height ?? 99) + 1;
    this.chain.push({
      height,
      hash,
      prevHash: parent?.hash ?? "genesis",
      timestamp: T + height * 25,
      txCount: 1,
    });
    if (!this.movements.has(hash)) this.movements.set(hash, { movements, unresolvedInputs: 0 });
  }

  /** Puts back a block that was removed, with the hash and the movements it had. */
  restore(block: ChainBlock): void {
    this.chain.push(block);
  }
}

export class Server {
  readonly log: EventLog;
  readonly feed: Feed;
  readonly movements: Movements;
  readonly payments: PendingPayments;
  readonly clients: Clients;

  constructor(
    private readonly index: FakeIndex,
    run: string,
    mostMovements?: number,
  ) {
    this.log = new EventLog(run);
    this.feed = new Feed(this.log, T);
    this.movements = new Movements(mostMovements);
    this.payments = new PendingPayments(T);
    this.clients = new Clients(this.log, this.movements, this.payments, (run) => run());
    this.readBlocks();
    this.feed.onPending({ span: watchSpan(), rows: [] }, T);
  }

  readBlocks(): void {
    this.feed.onBlocks({ blocks: this.index.chain.slice(-101), nodeTip: null }, T);
    this.clients.sendAll();
  }

  /** Reads the movements of at most this many blocks, as the service's loop does. */
  readMovements(most = Infinity): void {
    for (let i = 0; i < most; i += 1) {
      const chain = this.log.chainAt(this.log.last);
      const block = this.movements.nextMissing(chain);
      if (block === null) return;
      this.movements.put(block.hash, this.index.movements.get(block.hash)!, chain);
      this.clients.sendAll();
    }
  }
}

/** A connection whose reader can stop taking anything for a while. */
export class FakeConnection implements Connection {
  readonly format = WEBSOCKET;
  ended = false;
  reading = true;
  readonly #unread: string[] = [];
  #drained: () => void = () => undefined;
  #closed: () => void = () => undefined;

  constructor(private readonly receive: (message: string) => void) {}

  write(frames: readonly Buffer[]): boolean {
    this.#unread.push(...frames.map(String));
    if (this.reading) this.#deliver();
    return this.reading;
  }

  #deliver(): void {
    for (const message of this.#unread.splice(0)) this.receive(message);
  }

  resume(): void {
    this.reading = true;
    this.#deliver();
    this.#drained();
  }

  onDrain(listener: () => void): void {
    this.#drained = listener;
  }
  onClose(listener: () => void): void {
    this.#closed = listener;
  }
  beat(): void {}
  end(_reason: EndReason): void {
    this.destroy();
  }
  destroy(): void {
    this.ended = true;
    this.#closed();
  }
}

/**
 * Holds the watched addresses' movements by block hash, from nothing but messages and, when told that
 * something was skipped, a read of the index.
 */
export class Wallet {
  /** Block hash to the transactions in it that touched a watched address. */
  readonly held = new Map<string, { height: number; txids: string[] }>();
  /** Our blocks, oldest first, from `hello` and what followed; and the height it was told up to. */
  chain: BlockRef[] = [];
  told: number | null = null;
  #after: BlockRef | null = null;
  lastId = "";
  rereads = 0;
  readonly messages: { event: string; data: unknown }[] = [];
  /** The last list of what is pending; null until one has come after the last `watching`. */
  pending: PendingEvent | null = null;
  connection!: FakeConnection;
  #client!: Client;

  constructor(
    private readonly index: FakeIndex,
    private server: Server,
    public addresses: string[],
  ) {}

  connect(server = this.server, withId = true): void {
    this.server = server;
    const connection = new FakeConnection((message) => this.#on(message));
    this.connection = connection;
    const { log, feed, clients } = server;
    const both = channelSet(["blocks", "mempool"]);
    const resume = withId && this.lastId !== "" ? log.resume(this.lastId, both) : null;
    const resumed = resume !== null && "position" in resume;
    const position = resumed ? resume.position : log.last;
    const hello = feed.hello(both.channels, position, resumed, T);
    connection.write([WEBSOCKET.frame("hello", JSON.stringify(hello), log.idAt(position, both))]);
    this.#client = clients.add(connection, "203.0.113.7", both, position, false, T);
    this.watch(this.#after);
  }

  /** Continues from the newest block it was told of that is still in the chain `hello` lists. */
  #onHello(blocks: BlockRef[]): void {
    const listed = new Set(blocks.map((b) => b.hash));
    this.#after = this.toldBlocks().findLast((b) => listed.has(b.hash)) ?? null;
    this.told = this.#after?.height ?? null;
    this.chain = blocks.toReversed();
  }

  get watcher() {
    return this.#client.watcher;
  }

  toldBlocks(): BlockRef[] {
    return this.chain.filter((b) => this.told !== null && b.height <= this.told);
  }

  watch(after: BlockRef | null = null, ref: number | null = null): void {
    this.#client.watcher.ask({
      names: new Map(this.addresses.map((a) => [a, a])),
      after,
      ref,
    });
    this.server.clients.send(this.#client);
  }

  #on(message: string): void {
    const { id, event, data } = JSON.parse(message) as { id?: string; event: string; data: never };
    if (id !== undefined) this.lastId = id;
    this.messages.push({ event, data });
    if (event === "reorg") {
      const { fromHeight, removed } = data as ReorgEvent;
      for (const { hash } of removed) this.held.delete(hash);
      this.chain = this.chain.filter((b) => b.height < fromHeight);
      if (this.told !== null) this.told = Math.min(this.told, fromHeight - 1);
    }
    if (event === "hello") this.#onHello((data as HelloEvent).blocks!);
    if (event === "block") this.chain.push(data);
    if (event === "reset") {
      this.chain = (data as ResetEvent).blocks!.toReversed();
      this.told = null;
    }
    if (event === "pending") this.pending = data;
    if (event === "watching") this.#onWatching(data);
    if (event === "addresses") {
      const { block, movements } = data as AddressesEvent;
      this.#hold(
        block,
        movements!.map((m) => m.txid),
      );
      this.told = block.height;
    }
  }

  #onWatching({ after, resumed }: WatchingEvent): void {
    for (const [hash, { height }] of this.held) if (height > after.height) this.held.delete(hash);
    this.told = after.height;
    this.pending = null;
    if (resumed) return;
    this.rereads += 1;
    this.held.clear();
    for (const [hash, held] of this.truth())
      if (held.height <= after.height) this.held.set(hash, held);
  }

  #hold({ height, hash }: BlockRef, txids: string[]): void {
    if (txids.length > 0) this.held.set(hash, { height, txids });
  }

  /** What a read of the index says of the watched addresses. */
  truth(): Map<string, { height: number; txids: string[] }> {
    const watched = new Set(this.addresses);
    return new Map(
      this.index.chain.flatMap(({ height, hash }) => {
        const { movements } = this.index.movements.get(hash)!;
        const txids = movements.filter((m) => watched.has(m.key)).map((m) => m.txid);
        return txids.length === 0 ? [] : [[hash, { height, txids }] as const];
      }),
    );
  }

  of<T>(event: string): T[] {
    return this.messages.filter((m) => m.event === event).map((m) => m.data as T);
  }
}
