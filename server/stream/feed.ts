import { blockChanges, chainOf, HELD_BLOCKS, refOf, refsOf } from "./blocks";
import type { EventLog } from "./event-log";
import {
  CHANNEL_LIMITS,
  CHANNELS,
  REREAD,
  type ChainBlock,
  type Channel,
  type ChannelState,
  type GapEvent,
  type GapReason,
  type HeartbeatEvent,
  type HelloEvent,
  type ResetEvent,
} from "./events";
import { PendingTracker, transactionEvent, type PendingRow } from "./pending";
import { SpanWatch, WATCH_STALE_SEC, type WatchSpan } from "./watch-span";

/** No good read for this long is a gap, whatever the reads themselves are doing. */
export const READ_GAP_SEC = 10;
/**
 * How long our index may trail our node, or nothing may tell whether it does, before the blocks
 * channel says so. The index stores 99% of blocks within 39 s of our node having them.
 */
export const BEHIND_GAP_SEC = 60;

export interface BlocksRead {
  blocks: ChainBlock[];
  /** The newest tip the mempool recorder saw our node on. */
  nodeTip: { height: number; seenAt: number } | null;
}

export interface PendingRead {
  span: WatchSpan | null;
  rows: PendingRow[];
}

/**
 * Turns what each read found into events. Holds the state, does no I/O and starts no timer; every
 * time is unix seconds, given by the caller.
 */
export class Feed {
  readonly #log: EventLog;
  readonly #tracker = new PendingTracker();
  readonly #watch = new SpanWatch();
  #chain: readonly ChainBlock[] = [];
  #behindSince: number | null = null;
  readonly #readAt: Record<Channel, number | null> = { blocks: null, mempool: null };
  readonly #gaps: Record<Channel, Map<GapReason, number>> = {
    blocks: new Map(),
    mempool: new Map(),
  };

  constructor(
    log: EventLog,
    private readonly startedAt: number,
  ) {
    this.#log = log;
  }

  /** Both channels have been read once: before that there is nothing true to greet a client with. */
  get ready(): boolean {
    return CHANNELS.every((c) => this.#readAt[c] !== null);
  }

  /** The older of the two channels' last good reads. */
  get readAt(): number | null {
    const { blocks, mempool } = this.#readAt;
    return blocks === null || mempool === null ? null : Math.min(blocks, mempool);
  }

  pendingWindowStart(now: number): number {
    return this.#tracker.windowStart(now);
  }

  onBlocks({ blocks, nodeTip }: BlocksRead, now: number): void {
    const read = chainOf(blocks);
    this.#noticeSilence("blocks", now);
    const before = this.#chain;
    this.#chain = read.slice(-HELD_BLOCKS);
    if (this.#readAt.blocks === null) this.#log.startFrom(this.#chain);
    else this.#announceBlocks(before, read, now);
    this.#judgeIndex(nodeTip, now);
    this.#readAt.blocks = now;
    this.#closeGap("blocks", "read-failed", now, now);
  }

  #announceBlocks(before: readonly ChainBlock[], read: ChainBlock[], now: number): void {
    const { reorg, added, skipped } = blockChanges(before, read);
    if (skipped) {
      const reset: ResetEvent = { reason: "blocks-skipped", blocks: refsOf(this.#chain) };
      this.#emit("blocks", "reset", reset, now);
      return;
    }
    // The chain as of each event, so that a client resuming between two is told the right one.
    let chain = before;
    if (reorg) {
      chain = chain.filter((b) => b.height < reorg.fromHeight);
      this.#emit("blocks", "reorg", reorg, now, chain);
    }
    for (const block of added) {
      chain = [...chain, block].slice(-HELD_BLOCKS);
      const { height, hash, prevHash, timestamp, txCount } = block;
      const data = { height, hash, prevHash, timestamp, txCount };
      this.#emit("blocks", "block", data, now, chain);
    }
  }

  /** Whether our node has blocks our index still lacks. */
  #judgeIndex(nodeTip: BlocksRead["nodeTip"], now: number): void {
    const height = this.#chain.at(-1)!.height;
    if (nodeTip === null || nodeTip.height <= height) {
      this.#behindSince = null;
      this.#closeGap("blocks", "index-behind", now, now);
      return;
    }
    this.#behindSince ??= Math.min(now, nodeTip.seenAt);
    if (now - this.#behindSince >= BEHIND_GAP_SEC) {
      this.#openGap("blocks", "index-behind", this.#behindSince, now);
    }
  }

  onPending({ span, rows }: PendingRead, now: number): void {
    this.#noticeSilence("mempool", now);
    const { gap } = this.#watch.judge(span, now);
    if (gap) this.#openGap("mempool", "not-watching", gap.from, now, gap.to);
    for (const row of this.#tracker.accept(rows, now)) {
      this.#emit("mempool", "transaction", transactionEvent(row), now);
    }
    if (gap && gap.to !== null) this.#closeGap("mempool", "not-watching", gap.to, now);
    this.#readAt.mempool = now;
    this.#closeGap("mempool", "read-failed", now, now);
  }

  /** Called every second by a timer of its own: a read that never returns must not hide itself. */
  tick(now: number): void {
    for (const channel of CHANNELS) this.#noticeSilence(channel, now);
    // Our node's tip comes from the mempool recorder. Without it, a stopped index looks like a chain
    // with no new blocks.
    const heardAt = this.#watch.lastPollAt ?? this.startedAt;
    if (now - heardAt >= BEHIND_GAP_SEC) this.#openGap("blocks", "not-watching", heardAt, now);
    else if (now - heardAt <= WATCH_STALE_SEC) {
      this.#closeGap("blocks", "not-watching", now, now);
    }
    this.#log.trim(now);
  }

  #noticeSilence(channel: Channel, now: number): void {
    const readAt = this.#readAt[channel];
    if (readAt !== null && now - readAt > READ_GAP_SEC) {
      this.#openGap(channel, "read-failed", readAt, now);
    }
  }

  /** `to` is set when the gap is already over: then its one event, sent by `#closeGap`, says it all. */
  #openGap(
    channel: Channel,
    reason: GapReason,
    from: number,
    now: number,
    to: number | null = null,
  ): void {
    if (this.#gaps[channel].has(reason)) return;
    this.#gaps[channel].set(reason, from);
    if (to === null) this.#appendGap({ channel, reason, from, to, reread: REREAD[channel] }, now);
  }

  #closeGap(channel: Channel, reason: GapReason, to: number, now: number): void {
    const from = this.#gaps[channel].get(reason);
    if (from === undefined) return;
    this.#gaps[channel].delete(reason);
    this.#appendGap({ channel, reason, from, to, reread: REREAD[channel] }, now);
  }

  #appendGap(gap: GapEvent, now: number): void {
    this.#emit(gap.channel, "gap", gap, now);
  }

  /** Before the first blocks there is no client yet, and no chain to state beside an event. */
  #emit(channel: Channel, type: string, data: unknown, now: number, chain = this.#chain): void {
    if (chain.length > 0) this.#log.append(channel, type, data, chain, now);
  }

  #stateOf(channel: Channel, now: number): ChannelState {
    const readAt = this.#readAt[channel] ?? this.startedAt;
    const gaps = [...this.#gaps[channel]].map(([reason, from]) => ({ reason, from }));
    const heardAt = this.#watch.lastPollAt;
    const watched = heardAt !== null && now - heardAt <= WATCH_STALE_SEC;
    return {
      readAt,
      vouched: gaps.length === 0 && watched && now - readAt <= READ_GAP_SEC,
      gaps,
    };
  }

  /** The greeting of a client that continues from `position`. */
  hello(channels: readonly Channel[], position: number, resumed: boolean, now: number): HelloEvent {
    return {
      channels: Object.fromEntries(
        channels.map((c) => [c, { ...this.#stateOf(c, now), limits: CHANNEL_LIMITS[c] }]),
      ),
      resumed,
      ...(channels.includes("blocks") ? { blocks: refsOf(this.#log.chainAt(position)) } : {}),
      asOf: now,
    };
  }

  heartbeat(channels: readonly Channel[], now: number): HeartbeatEvent {
    const tip = this.#chain.at(-1);
    return {
      channels: Object.fromEntries(channels.map((c) => [c, this.#stateOf(c, now)])),
      ...(channels.includes("blocks") && tip ? { tip: refOf(tip) } : {}),
      asOf: now,
    };
  }
}
