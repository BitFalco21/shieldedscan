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
/** How long clients are asked to wait before coming back: a moment, or spread out after a stop. */
const RETRY_MS = { ordinary: [2_000, 5_000], stopping: [1_000, 15_000] } as const;

const between = ([min, max]: readonly [number, number]): number =>
  Math.round(min + Math.random() * (max - min));
export const retryLine = (when: keyof typeof RETRY_MS): string =>
  `retry: ${between(RETRY_MS[when])}\n\n`;

export interface Refusal {
  status: 429 | 503;
  message: string;
  retryAfter: number;
}

interface Client {
  res: ServerResponse;
  set: ChannelSet;
  /** Has been handed everything up to this event. */
  position: number;
  /** The connection holds unsent bytes: nothing more is written until it drains. */
  blocked: boolean;
  endsAt: number;
}

/**
 * The open connections, and how many each address holds. An address is only a counter's key, and the
 * key goes when its last connection closes: nothing here logs, counts or states one.
 */
export class Clients {
  readonly #clients = new Set<Client>();
  readonly #openBy = new Map<string, number>();
  #overTor = 0;

  constructor(private readonly log: EventLog) {}

  get size(): number {
    return this.#clients.size;
  }

  /** Addresses held as keys now, for tests. */
  get addresses(): number {
    return this.#openBy.size;
  }

  /** Why one more connection from this address is refused, or null. */
  refusal(address: string): Refusal | null {
    const { perIp, allCallers, allOverTor } = V1_STREAM_LIMITS.openAtOnce;
    if ((this.#openBy.get(keyOf(address)) ?? 0) >= perIp) {
      return {
        status: 429,
        message: `${perIp} streams are already open from this address; one connection can carry both channels`,
        retryAfter: 60,
      };
    }
    if (this.size >= allCallers || (isTorCircuit(address) && this.#overTor >= allOverTor)) {
      return { status: 503, message: "every stream place is taken; retry later", retryAfter: 60 };
    }
    return null;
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
    const key = keyOf(address);
    const tor = isTorCircuit(address) ? 1 : 0;
    const endsAt = now + between(LIFETIME_SEC);
    const client: Client = { res, set, position, blocked, endsAt };
    this.#clients.add(client);
    this.#openBy.set(key, (this.#openBy.get(key) ?? 0) + 1);
    this.#overTor += tor;
    res.on("drain", () => {
      client.blocked = false;
      this.#send(client);
    });
    // A write to a connection that has just gone; `close` follows and does the work.
    res.on("error", () => undefined);
    res.once("close", () => {
      this.#clients.delete(client);
      const left = this.#openBy.get(key)! - 1;
      if (left === 0) this.#openBy.delete(key);
      else this.#openBy.set(key, left);
      this.#overTor -= tor;
    });
    this.#send(client);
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

/** The site's rule for who one visitor is (an IPv6 /64 counts as one); a Tor circuit is itself. */
const keyOf = (address: string): string => (isTorCircuit(address) ? address : visitorKey(address));

function finish(res: ServerResponse, when: keyof typeof RETRY_MS): void {
  if (res.writableEnded) return;
  res.end(retryLine(when));
  setTimeout(() => res.destroy(), CLOSE_GRACE_MS).unref();
}
