import { randomBytes } from "node:crypto";
import { CHANNELS, type ChainBlock, type Channel, type ResetReason } from "./events";

/** How long an event can be asked for again, and the most that are kept. */
export const KEEP_SEC = 600;
export const KEEP_EVENTS = 5_000;

interface Entry {
  channel: Channel;
  at: number;
  /** The event without its id: the id names the channels asked for, so it differs per client. */
  body: string;
  /** The finished bytes per set of channels, made once and shared by every client. */
  frames: Map<string, Buffer>;
  /** Our chain once this event had happened. */
  chain: readonly ChainBlock[];
}

/** Which channels a client listens to, always in one order, and their short name in its ids. */
export interface ChannelSet {
  channels: readonly Channel[];
  code: string;
}

export function channelSet(channels: Iterable<Channel>): ChannelSet {
  const asked = new Set(channels);
  const ordered = CHANNELS.filter((c) => asked.has(c));
  return { channels: ordered, code: ordered.map((c) => c[0]).join("") };
}

export const eventBody = (type: string, data: unknown): string =>
  `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * Every recent event, once, in order. A client is a position in this one list, whether it is
 * catching up or live, so there is no moment between the two where an event could be missed.
 *
 * Position `n` means "has everything up to event n". An id is `<run>-<channels>-<n>`: the run is this
 * process's own, so an id from before a restart is never mistaken for one of ours.
 */
export class EventLog {
  readonly run: string;
  readonly #entries: Entry[] = [];
  /** The newest event's number; events are numbered from 1. */
  #last = 0;
  /** Our chain after the newest event no longer kept. */
  #chainBefore: readonly ChainBlock[] = [];

  constructor(run: string = randomBytes(6).toString("hex")) {
    this.run = run;
  }

  get last(): number {
    return this.#last;
  }

  get size(): number {
    return this.#entries.length;
  }

  /** The earliest position that can still be continued from. */
  get #earliest(): number {
    return this.#last - this.#entries.length;
  }

  /** The chain clients are told of before any event happened. */
  startFrom(chain: readonly ChainBlock[]): void {
    this.#chainBefore = chain;
  }

  append(
    channel: Channel,
    type: string,
    data: unknown,
    chain: readonly ChainBlock[],
    now: number,
  ): void {
    this.#entries.push({
      channel,
      at: now,
      body: eventBody(type, data),
      frames: new Map(),
      chain,
    });
    this.#last += 1;
    this.trim(now);
  }

  trim(now: number): void {
    let drop = Math.max(0, this.#entries.length - KEEP_EVENTS);
    while (drop < this.#entries.length && this.#entries[drop]!.at < now - KEEP_SEC) drop += 1;
    if (drop === 0) return;
    this.#chainBefore = this.#entries[drop - 1]!.chain;
    this.#entries.splice(0, drop);
  }

  holds(position: number): boolean {
    return position >= this.#earliest && position <= this.#last;
  }

  chainAt(position: number): readonly ChainBlock[] {
    return this.#entries[position - this.#earliest - 1]?.chain ?? this.#chainBefore;
  }

  idAt(position: number, set: ChannelSet): string {
    return `${this.run}-${set.code}-${position}`;
  }

  /** The position an id names, or why it cannot be continued from. */
  resume(id: string, set: ChannelSet): { position: number } | { reset: ResetReason } {
    const [, run, code, n] = /^([0-9a-z]{1,32})-([a-z]{1,8})-(\d{1,15})$/.exec(id) ?? [];
    if (run !== this.run || !this.holds(Number(n))) return { reset: "id-not-kept" };
    if (code !== set.code) return { reset: "other-channels" };
    return { position: Number(n) };
  }

  /**
   * The next events after `position`, up to about `maxBytes`, and the position they lead to. Null
   * when that position is no longer kept: what followed it is lost to this client.
   */
  after(
    position: number,
    set: ChannelSet,
    maxBytes: number,
  ): { bytes: Buffer | null; position: number } | null {
    if (!this.holds(position)) return null;
    const frames: Buffer[] = [];
    let size = 0;
    while (position < this.#last && size < maxBytes) {
      const entry = this.#entries[position - this.#earliest]!;
      position += 1;
      if (!set.channels.includes(entry.channel)) continue;
      const frame = this.#frame(entry, position, set);
      frames.push(frame);
      size += frame.length;
    }
    const bytes = frames.length > 1 ? Buffer.concat(frames) : (frames[0] ?? null);
    return { bytes, position };
  }

  #frame(entry: Entry, n: number, set: ChannelSet): Buffer {
    let frame = entry.frames.get(set.code);
    if (frame === undefined) {
      frame = Buffer.from(`id: ${this.idAt(n, set)}\n${entry.body}`);
      entry.frames.set(set.code, frame);
    }
    return frame;
  }
}
