import { randomBytes } from "node:crypto";
import { CHANNEL_CODES, CHANNELS, type ChainBlock, type Channel, type ResetReason } from "./events";
import type { Format } from "./format";

/** How long an event can be asked for again, and the most that are kept of one channel. */
export const KEEP_SEC = 600;
export const KEEP_EVENTS = 5_000;

interface Entry {
  /** The event's number: one count over all channels. */
  n: number;
  at: number;
  type: string;
  json: string;
  /**
   * The finished bytes per format and set of channels, since the id names the channels: made once
   * and shared by every client.
   */
  frames: Map<string, Buffer>;
  /** Our chain once this event had happened. */
  chain: readonly ChainBlock[];
  /** Set where this event takes blocks back: from this height up, whatever was told of them is void. */
  undoneFrom: number | null;
}

/** What is kept of one channel, apart from the other: a flood of transactions costs no block. */
interface Kept {
  entries: Entry[];
  /** The number of the newest event no longer kept, or 0. */
  lost: number;
}

/** Which channels a client listens to, always in one order, and their short name in its ids. */
export interface ChannelSet {
  channels: readonly Channel[];
  code: string;
}

export function channelSet(channels: Iterable<Channel>): ChannelSet {
  const asked = new Set(channels);
  const ordered = CHANNELS.filter((c) => asked.has(c));
  return { channels: ordered, code: ordered.map((c) => CHANNEL_CODES[c]).join("") };
}

/** The next events for clients at one place, ready to be written. */
interface Batch {
  readonly frames: readonly Buffer[];
  readonly position: number;
  readonly undoneFrom: number | null;
}

/** Slow clients can each be at a place of their own. */
const MAX_BATCHES = 100;

/**
 * Every recent event, once, in one order. A client is a position in that order, whether it is
 * catching up or live, so there is no moment between the two where an event could be missed.
 *
 * Position `n` means "has everything up to event n". An id is `<run>-<channels>-<n>`: the run is this
 * process's own, so an id from before a restart is never mistaken for one of ours.
 */
export class EventLog {
  readonly run: string;
  /** What `after` answered since the last event: most clients are at the same place. */
  readonly #batches = new Map<string, Batch>();
  readonly #kept: Record<Channel, Kept> = {
    blocks: { entries: [], lost: 0 },
    mempool: { entries: [], lost: 0 },
    mined: { entries: [], lost: 0 },
    swaps: { entries: [], lost: 0 },
  };
  /** The newest event's number; events are numbered from 1. */
  #last = 0;
  /** Our chain after the newest blocks event no longer kept. */
  #chainBefore: readonly ChainBlock[] = [];

  constructor(run: string = randomBytes(6).toString("hex")) {
    this.run = run;
  }

  get last(): number {
    return this.#last;
  }

  get size(): number {
    return CHANNELS.reduce((sum, c) => sum + this.#kept[c].entries.length, 0);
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
    undoneFrom: number | null = null,
  ): void {
    this.#last += 1;
    this.#batches.clear();
    const entry = { n: this.#last, at: now, type, json: JSON.stringify(data), chain, undoneFrom };
    this.#kept[channel].entries.push({ ...entry, frames: new Map() });
    this.trim(now);
  }

  trim(now: number): void {
    for (const channel of CHANNELS) {
      const kept = this.#kept[channel];
      const { entries } = kept;
      let drop = Math.max(0, entries.length - KEEP_EVENTS);
      while (drop < entries.length && entries[drop]!.at < now - KEEP_SEC) drop += 1;
      if (drop === 0) continue;
      const newest = entries[drop - 1]!;
      kept.lost = newest.n;
      if (channel === "blocks") this.#chainBefore = newest.chain;
      entries.splice(0, drop);
    }
  }

  /** Whether everything these channels had after `position` is still kept. */
  holds(position: number, { channels }: ChannelSet): boolean {
    return position <= this.#last && channels.every((c) => position >= this.#kept[c].lost);
  }

  /** Every change of our chain is a blocks event, so the last one before `position` knows it. */
  chainAt(position: number): readonly ChainBlock[] {
    const { entries } = this.#kept.blocks;
    return entries[firstAfter(entries, position) - 1]?.chain ?? this.#chainBefore;
  }

  idAt(position: number, set: ChannelSet): string {
    return `${this.run}-${set.code}-${position}`;
  }

  /** The position an id names, or why it cannot be continued from. */
  resume(id: string, set: ChannelSet): { position: number } | { reset: ResetReason } {
    const [, run, code, n] = /^([0-9a-z]{1,32})-([a-z]{1,8})-(\d{1,15})$/.exec(id) ?? [];
    if (run !== this.run || !this.holds(Number(n), set)) return { reset: "id-not-kept" };
    if (code !== set.code) return { reset: "other-channels" };
    return { position: Number(n) };
  }

  /**
   * The next events after `position`, up to about `maxBytes`, and the position they lead to. Null
   * when that position is no longer kept: what followed it is lost to this client. `undoneFrom` is
   * the lowest height that any of them takes back.
   */
  after(position: number, set: ChannelSet, maxBytes: number, format: Format): Batch | null {
    if (!this.holds(position, set)) return null;
    const key = `${position}-${set.code}-${maxBytes}-${format.name}`;
    let batch = this.#batches.get(key);
    if (batch === undefined) {
      batch = this.#batchAfter(position, set, maxBytes, format);
      if (this.#batches.size >= MAX_BATCHES) this.#batches.clear();
      this.#batches.set(key, batch);
    }
    return batch;
  }

  #batchAfter(position: number, set: ChannelSet, maxBytes: number, format: Format): Batch {
    const queues = set.channels.map((channel) => {
      const { entries } = this.#kept[channel];
      return { entries, next: firstAfter(entries, position) };
    });
    const frames: Buffer[] = [];
    let undoneFrom: number | null = null;
    let size = 0;
    while (size < maxBytes) {
      const [queue] = queues
        .filter(({ entries, next }) => next < entries.length)
        .sort((a, b) => a.entries[a.next]!.n - b.entries[b.next]!.n);
      if (queue === undefined) {
        position = this.#last;
        break;
      }
      const entry = queue.entries[queue.next]!;
      queue.next += 1;
      position = entry.n;
      if (entry.undoneFrom !== null) {
        undoneFrom = Math.min(undoneFrom ?? entry.undoneFrom, entry.undoneFrom);
      }
      const frame = this.#frame(entry, set, format);
      frames.push(frame);
      size += frame.length;
    }
    return { frames, position, undoneFrom };
  }

  #frame(entry: Entry, set: ChannelSet, format: Format): Buffer {
    const kind = `${format.name}-${set.code}`;
    let frame = entry.frames.get(kind);
    if (frame === undefined) {
      frame = format.frame(entry.type, entry.json, this.idAt(entry.n, set));
      entry.frames.set(kind, frame);
    }
    return frame;
  }
}

/** The index of the first entry numbered above `position`; entries are in order. */
function firstAfter(entries: readonly Entry[], position: number): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (entries[middle]!.n > position) high = middle;
    else low = middle + 1;
  }
  return low;
}
