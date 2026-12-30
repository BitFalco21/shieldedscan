import type { ServerResponse } from "node:http";
import { visitorKey } from "@/lib/crawl-guard";
import { isTorCircuit } from "../mcp-limits";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import { eventBody, type ChannelSet, type EventLog } from "./event-log";

/** About an hour, spread out so that clients that came together do not leave together. */
const LIFETIME_SEC = [55 * 60, 65 * 60] as const;
/** Handed to one client per write; the rest follows once it has taken this. */
const WRITE_BYTES = 64 * 1024;
/** How long a finished connection may take to deliver its last bytes. */
const CLOSE_GRACE_MS = 5_000;
/**
 * How long clients are asked to wait before coming back: a moment, spread out after a stop, or
 * longer for one that had to make room, or it would push out the next one at once.
 */
const RETRY_MS = {
  ordinary: [2_000, 5_000],
  stopping: [1_000, 15_000],
  replaced: [60_000, 120_000],
} as const;

const between = ([min, max]: readonly [number, number]): number =>
  Math.round(min + Math.random() * (max - min));
export const retryLine = (when: keyof typeof RETRY_MS): string =>
  `retry: ${between(RETRY_MS[when])}\n\n`;

interface Client {
  res: ServerResponse;
  set: ChannelSet;
  /** Has been handed everything up to this event. */
  position: number;
  /** The connection holds unsent bytes: nothing more is written until it drains. */
  blocked: boolean;
  endsAt: number;
  overTor: boolean;
  /** The keys it is counted under. */
  groups: readonly Group[];
}

/** Connections counted together, and the most of them held at once. */
interface Group {
  key: string;
  limit: number;
}

/**
 * The open connections, and which of them each address holds. An address is only a key, and the key
 * goes when its last connection closes: nothing here logs, counts or states one.
 *
 * An address at its limit gets its new connection, and its oldest is ended. A client that vanished
 * without closing can look open for many minutes, and refusing would lock its address out meanwhile.
 */
export class Clients {
  readonly #clients = new Set<Client>();
  readonly #openBy = new Map<string, Set<Client>>();
  #overTor = 0;

  constructor(private readonly log: EventLog) {}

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
    res: ServerResponse,
    address: string,
    set: ChannelSet,
    position: number,
    blocked: boolean,
    now: number,
  ): void {
    const groups = groupsOf(address);
    for (const { key, limit } of groups) {
      const open = this.#openBy.get(key);
      if (open !== undefined && open.size >= limit) this.#replace(this.#toReplace(open));
    }
    const overTor = isTorCircuit(address);
    const endsAt = now + between(LIFETIME_SEC);
    const client: Client = { res, set, position, blocked, endsAt, overTor, groups };
    this.#clients.add(client);
    for (const { key } of groups) {
      const open = this.#openBy.get(key) ?? new Set();
      this.#openBy.set(key, open.add(client));
    }
    if (overTor) this.#overTor += 1;
    res.on("drain", () => {
      client.blocked = false;
      this.#send(client);
    });
    // A write to a connection that has just gone; `close` follows and does the work.
    res.on("error", () => undefined);
    res.once("close", () => this.#release(client));
    this.#send(client);
  }

  #release(client: Client): void {
    if (!this.#clients.delete(client)) return;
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
    finish(client.res, "replaced");
  }

  /**
   * The oldest connection of the address that holds most of them, so that a neighbour in the same
   * network cannot push out one that holds a single place.
   */
  #toReplace(open: Set<Client>): Client {
    const held = (client: Client) => this.#openBy.get(client.groups[0]!.key)!.size;
    return [...open].reduce((most, client) => (held(client) > held(most) ? client : most));
  }

  /** Hands every client what it has not had yet. */
  sendAll(): void {
    for (const client of this.#clients) this.#send(client);
  }

  #send(client: Client): void {
    while (!client.res.writableEnded) {
      const next = this.log.after(client.position, client.set, WRITE_BYTES);
      if (next === null) {
        // It fell behind what is kept. Cut, it comes back with its last id and is told so.
        client.res.destroy();
        return;
      }
      if (client.blocked || next.position === client.position) return;
      client.position = next.position;
      if (next.bytes !== null) client.blocked = !client.res.write(next.bytes);
    }
  }

  /**
   * The heartbeat, to clients that have everything: its id is the newest event's, which would tell
   * one still catching up that it missed nothing. One frame per set of channels.
   */
  heartbeat(bodyFor: (set: ChannelSet) => unknown): void {
    const frames = new Map<string, Buffer>();
    for (const client of this.#clients) {
      const { set } = client;
      if (client.blocked || client.position !== this.log.last || client.res.writableEnded) continue;
      let frame = frames.get(set.code);
      if (frame === undefined) {
        const id = this.log.idAt(this.log.last, set);
        frame = Buffer.from(`id: ${id}\n${eventBody("heartbeat", bodyFor(set))}`);
        frames.set(set.code, frame);
      }
      client.blocked = !client.res.write(frame);
    }
  }

  /** Ends the connections whose hour is over; their clients come back and continue. */
  endExpired(now: number): void {
    for (const client of this.#clients) if (now >= client.endsAt) finish(client.res, "ordinary");
  }

  endAll(): void {
    for (const client of this.#clients) finish(client.res, "stopping");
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

function finish(res: ServerResponse, when: keyof typeof RETRY_MS): void {
  if (res.writableEnded) return;
  res.end(retryLine(when));
  setTimeout(() => res.destroy(), CLOSE_GRACE_MS).unref();
}
