import { visitorKey } from "@/lib/crawl-guard";
import { isTorCircuit } from "../mcp-limits";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { between, type Connection } from "./connection";
import type { ChannelSet, EventLog } from "./event-log";
import type { Movements } from "./movements";
import type { PendingPayments } from "./payments";
import { Watcher } from "./watcher";

/** About an hour, spread out so that clients that came together do not leave together. */
export const LIFETIME_SEC = [55 * 60, 65 * 60] as const;
/** Handed to one client per write; the rest follows once it has taken this. */
const WRITE_BYTES = 64 * 1024;
/** Served to one client before the next has its turn: a hundred blocks owed to one are not free. */
const WRITES_PER_TURN = 8;
/** Then everything else has its turn: new connections, their messages, our reads. */
const TURN_MS = 10;

export interface Client {
  readonly connection: Connection;
  readonly set: ChannelSet;
  readonly watcher: Watcher;
  /** Has been handed everything up to this event. */
  position: number;
  /** The connection holds unsent bytes: nothing more is written until it drains. */
  blocked: boolean;
  /** The last heartbeat, not sent yet. */
  beatDue: boolean;
  readonly endsAt: number;
  readonly overTor: boolean;
  /** The keys it is counted under. */
  readonly groups: readonly Group[];
}

/** What a heartbeat may say to a client besides the state of its channels. */
interface Watching {
  /** It watches addresses. */
  addresses: boolean;
  /** Its list of what is pending is the current one. */
  pending: boolean;
}

/** One round of heartbeats, and its finished messages. */
interface Beat {
  bodyFor: (set: ChannelSet, watching: Watching) => unknown;
  frames: Map<string, Buffer>;
}

/** Connections counted together, and the most of them held at once. */
interface Group {
  key: string;
  limit: number;
}

/**
 * The open connections, and which of them each address holds. An address is only a key, and the key
 * goes when its last connection closes: nothing here logs, counts or states one. What a connection
 * watches is known to its own `Watcher` alone and goes with it.
 *
 * An address at its limit gets its new connection, and its oldest is ended. A client that vanished
 * without closing can look open for many minutes, and refusing would lock its address out meanwhile.
 */
export class Clients {
  readonly #clients = new Set<Client>();
  readonly #openBy = new Map<string, Set<Client>>();
  #overTor = 0;
  /** Clients that may lack something, in the order they are served. */
  readonly #queue = new Set<Client>();
  #deferred = false;
  #beat: Beat = { bodyFor: () => null, frames: new Map() };

  constructor(
    private readonly log: EventLog,
    private readonly movements: Movements,
    private readonly payments: PendingPayments | null = null,
    /** Runs the rest of a long turn later. */
    private readonly defer: (run: () => void) => void = setImmediate,
  ) {}

  get size(): number {
    return this.#clients.size;
  }

  /** Addresses and networks held as keys now, for tests. */
  get addresses(): number {
    return this.#openBy.size;
  }

  /**
   * Whether every place is taken, for everyone or for callers over Tor. Never for an address at its
   * own limit: its new connection takes the place of one it already has.
   */
  isFull(address: string): boolean {
    if (groupsOf(address).some((g) => (this.#openBy.get(g.key)?.size ?? 0) >= g.limit))
      return false;
    const { allCallers, allOverTor } = V1_STREAM_LIMITS.openAtOnce;
    return this.size >= allCallers || (isTorCircuit(address) && this.#overTor >= allOverTor);
  }

  /** Registers a connection whose greeting is written, and sends what followed `position`. */
  add(
    connection: Connection,
    address: string,
    set: ChannelSet,
    position: number,
    blocked: boolean,
    now: number,
  ): Client {
    const groups = groupsOf(address);
    for (const { key, limit } of groups) {
      const open = this.#openBy.get(key);
      if (open !== undefined && open.size >= limit) this.#replace(this.#toReplace(open));
    }
    const overTor = isTorCircuit(address);
    const endsAt = now + between(LIFETIME_SEC);
    const watcher = new Watcher(set.channels.includes("mempool") ? this.payments : null);
    const client: Client = {
      connection,
      set,
      watcher,
      position,
      blocked,
      beatDue: false,
      endsAt,
      overTor,
      groups,
    };
    this.#clients.add(client);
    for (const { key } of groups) {
      const open = this.#openBy.get(key) ?? new Set();
      this.#openBy.set(key, open.add(client));
    }
    if (overTor) this.#overTor += 1;
    connection.onDrain(() => {
      client.blocked = false;
      this.send(client);
    });
    connection.onClose(() => this.#release(client));
    this.send(client);
    return client;
  }

  #release(client: Client): void {
    if (!this.#clients.delete(client)) return;
    this.#queue.delete(client);
    for (const { key } of client.groups) {
      const open = this.#openBy.get(key)!;
      open.delete(client);
      if (open.size === 0) this.#openBy.delete(key);
    }
    if (client.overTor) this.#overTor -= 1;
  }

  /** Its place is free at once: whether its connection ever says that it closed is unknown. */
  #replace(client: Client): void {
    this.#release(client);
    client.connection.end("replaced");
  }

  /**
   * The oldest connection of the address that holds most of them, so that a neighbour in the same
   * network cannot push out one that holds a single place.
   */
  #toReplace(open: Set<Client>): Client {
    const held = (client: Client) => this.#openBy.get(client.groups[0]!.key)!.size;
    return [...open].reduce((most, client) => (held(client) > held(most) ? client : most));
  }

  /** Hands every client what it has not had yet: part of them now, the rest in turns. */
  sendAll(): void {
    for (const client of this.#clients) this.#queue.add(client);
    this.#serveQueue();
  }

  /** Serves one client at once; what is left of a long backlog waits for its turn. */
  send(client: Client): void {
    if (!this.#serve(client)) return;
    this.#queue.add(client);
    this.#later();
  }

  #later(): void {
    if (this.#deferred) return;
    this.#deferred = true;
    this.defer(() => {
      this.#deferred = false;
      this.#serveQueue();
    });
  }

  /** One put back goes to the end, so that all advance together. */
  #serveQueue(): void {
    const startedAt = performance.now();
    for (const client of this.#queue) {
      this.#queue.delete(client);
      if (this.#serve(client)) this.#queue.add(client);
      if (performance.now() - startedAt < TURN_MS) continue;
      if (this.#queue.size > 0) this.#later();
      return;
    }
  }

  /**
   * The logged events first, in their order; then, once it has them all, its addresses; and a heartbeat
   * once it is owed nothing, for it says up to where everything was told. True when there is more.
   */
  #serve(client: Client): boolean {
    const { connection, set, watcher } = client;
    for (let writes = 0; !connection.ended; writes += 1) {
      if (!this.log.holds(client.position, set)) {
        // It fell behind what is kept. Cut, it comes back with its last id and is told so.
        connection.destroy();
        return false;
      }
      if (client.blocked) return false;
      if (writes >= WRITES_PER_TURN) return true;
      const next = this.log.after(client.position, set, WRITE_BYTES, connection.format)!;
      if (next.position !== client.position) {
        client.position = next.position;
        if (next.undoneFrom !== null) watcher.undone(next.undoneFrom);
        if (next.frames.length > 0) client.blocked = !connection.write(next.frames);
        continue;
      }
      const message = watcher.next(this.log.chainAt(this.log.last), this.movements);
      if (message !== null) this.tell(client, message.type, message.data);
      else {
        if (client.beatDue) this.#sendBeat(client);
        return false;
      }
    }
    return false;
  }

  /** One message for this client alone. It carries no id: nothing can be continued from it. */
  tell(client: Client, type: string, data: unknown): void {
    const { connection } = client;
    if (connection.ended) return;
    client.blocked = !connection.write([connection.format.frame(type, JSON.stringify(data))]);
  }

  /** A heartbeat for every client, each once it has everything. */
  heartbeat(bodyFor: Beat["bodyFor"]): void {
    this.#beat = { bodyFor, frames: new Map() };
    for (const client of this.#clients) {
      client.connection.beat();
      client.beatDue = true;
    }
    this.sendAll();
  }

  /**
   * One frame for all that are told the same. Its id is the newest event's, and it may say up to which
   * block addresses were looked through: true only for a client that is owed nothing.
   */
  #sendBeat(client: Client): void {
    client.beatDue = false;
    const { connection, set, watcher } = client;
    const { bodyFor, frames } = this.#beat;
    const { last } = this.log;
    const at = `${last}-${this.movements.version}`;
    const watching = { addresses: watcher.watching, pending: watcher.pendingHolds };
    const kind = `${connection.format.name}-${set.code}-${watching.addresses}-${watching.pending}-${at}`;
    let frame = frames.get(kind);
    if (frame === undefined) {
      const data = JSON.stringify(bodyFor(set, watching));
      frame = connection.format.frame("heartbeat", data, this.log.idAt(last, set));
      frames.set(kind, frame);
    }
    client.blocked = !connection.write([frame]);
  }

  /** Ends the connections whose hour is over; their clients come back and continue. */
  endExpired(now: number): void {
    for (const { connection, endsAt } of this.#clients) {
      if (now >= endsAt) connection.end("lifetime");
    }
  }

  endAll(): void {
    for (const { connection } of this.#clients) connection.end("restarting");
  }
}

/**
 * The site's rule for who one visitor is (an IPv6 /64 counts as one); a Tor circuit is itself. One
 * IPv6 customer can hold a whole /48, 65,536 of those, so the /48 has a limit too.
 */
function groupsOf(address: string): Group[] {
  const { perIp, perIpv6Network } = V1_STREAM_LIMITS.openAtOnce;
  if (isTorCircuit(address)) return [{ key: address, limit: perIp }];
  const visitor = { key: visitorKey(address), limit: perIp };
  const network = /^(\w+:\w+:\w+):\w+::\/64$/.exec(visitor.key)?.[1];
  if (network === undefined) return [visitor];
  return [visitor, { key: `${network}::/48`, limit: perIpv6Network }];
}
