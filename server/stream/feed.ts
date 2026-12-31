import { VENUE_STALE_AFTER_SECONDS } from "@/data/crosschain/store";
import { CHAIN_NETWORK } from "../chain-network";
import { blockChanges, chainOf, HELD_BLOCKS, refOf, refsOf } from "./blocks";
import type { EventLog } from "./event-log";
import {
  CHANNEL_LIMITS,
  CHANNELS,
  DEFAULT_CHANNELS,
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
import { MINED_GIVE_UP_SEC, minedEvent, MinedQueue, type MinedEntry } from "./mined";
import { PendingTracker, transactionEvent, type PendingRow } from "./pending";
import type { V1TransactionListItem } from "../v1/dto";
import { SwapTracker, type SwapsRead } from "./swaps";
import { SpanWatch, WATCH_STALE_SEC, type WatchSpan } from "./watch-span";

/** No good read for this long is a gap, whatever the reads themselves are doing. */
export const READ_GAP_SEC = 10;
/** Swaps are read every few seconds and are minutes old by then. */
export const SWAPS_READ_GAP_SEC = 30;
/** A protocol silent for this long is no longer followed: the site's own rule. */
export const VENUE_SILENT_SEC = VENUE_STALE_AFTER_SECONDS;
/**
 * How long our index may trail our node, or nothing may tell whether it does, before the blocks
 * channel says so. The index stores 99% of blocks within 39 s of our node having them.
 */
export const BEHIND_GAP_SEC = 60;
/** Behind for this long, the channel is no longer vouched for. Above the usual lag, or it would flap. */
export const BEHIND_DOUBT_SEC = 10;

export interface BlocksRead {
  blocks: ChainBlock[];
  /** The newest tip the mempool recorder saw our node on. */
  nodeTip: { height: number; hash: string; seenAt: number } | null;
}

type OpenGap = ChannelState["gaps"][number];

const readGapSec = (channel: Channel): number =>
  channel === "swaps" ? SWAPS_READ_GAP_SEC : READ_GAP_SEC;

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
  /** When the newest block we hold became the newest. */
  #tipSince = 0;
  #behindSince: number | null = null;
  /** Reads in a row that left transactions for the next one. */
  #lateReads = 0;
  readonly #mined = new MinedQueue();
  readonly #swaps = new SwapTracker();
  readonly #readAt: Record<Channel, number | null> = {
    blocks: null,
    mempool: null,
    mined: null,
    swaps: null,
  };
  /** By reason, and by venue where one is silent. */
  readonly #gaps: Record<Channel, Map<string, OpenGap>> = {
    blocks: new Map(),
    mempool: new Map(),
    mined: new Map(),
    swaps: new Map(),
  };

  constructor(
    log: EventLog,
    private readonly startedAt: number,
  ) {
    this.#log = log;
  }

  /** Each has been read once: before that there is nothing true to greet a client with. */
  isReady(channels: readonly Channel[]): boolean {
    return [...DEFAULT_CHANNELS, ...channels].every((c) => this.#readAt[c] !== null);
  }

  /** The older of the last good reads of what everyone gets. */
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
    if (this.#chain.at(-1)!.hash !== before.at(-1)?.hash) this.#tipSince = now;
    if (this.#readAt.blocks === null) this.#log.startFrom(this.#chain);
    else this.#announceBlocks(before, read, now);
    this.#judgeIndex(nodeTip, before, now);
    this.#readAt.blocks = now;
    this.#closeGap("blocks", "read-failed", now, now);
  }

  #announceBlocks(before: readonly ChainBlock[], read: ChainBlock[], now: number): void {
    const { reorg, added, skipped } = blockChanges(before, read);
    if (skipped) {
      const reset: ResetEvent = { reason: "blocks-skipped", blocks: refsOf(this.#chain) };
      this.#mined.clear();
      this.#emit("blocks", "reset", reset, now, this.#chain, 0);
      return;
    }
    // The chain as of each event, so that a client resuming between two is told the right one.
    let chain = before;
    if (reorg) {
      chain = chain.filter((b) => b.height < reorg.fromHeight);
      this.#mined.undone(reorg.fromHeight);
      this.#emit("blocks", "reorg", reorg, now, chain, reorg.fromHeight);
    }
    for (const block of added) {
      chain = [...chain, block].slice(-HELD_BLOCKS);
      const { height, hash, prevHash, timestamp, txCount } = block;
      const data = { height, hash, prevHash, timestamp, txCount };
      this.#emit("blocks", "block", data, now, chain);
      this.#mined.joined(block, now);
    }
  }

  /** Whether our node is on a block our index lacks: a newer one, or another at the same height. */
  #judgeIndex(nodeTip: BlocksRead["nodeTip"], before: readonly ChainBlock[], now: number): void {
    if (nodeTip === null || !this.#lacks(nodeTip)) {
      this.#behindSince = null;
      this.#closeGap("blocks", "index-behind", now, now);
      return;
    }
    // A tip we held until this read is a block just undone: we were level with it until now, however
    // long ago our node first showed it.
    const undone = before.some((b) => b.hash === nodeTip.hash);
    this.#behindSince ??= undone ? now : Math.min(nodeTip.seenAt, now);
    if (now - this.#behindSince >= BEHIND_GAP_SEC) {
      this.#openGap("blocks", "index-behind", this.#behindSince, now);
    }
  }

  /**
   * The recorder reads our node's tip every few seconds, so one below ours that we do not hold is
   * normally the block a reorg has just undone. Seen after we took our newest, it is where our node is.
   */
  #lacks({ height, hash, seenAt }: NonNullable<BlocksRead["nodeTip"]>): boolean {
    if (this.#chain.some((b) => b.hash === hash)) return false;
    return height >= this.#chain.at(-1)!.height || seenAt > this.#tipSince;
  }

  onPending({ span, rows }: PendingRead, now: number): void {
    this.#noticeSilence("mempool", now);
    const setBack = this.#tracker.takeSetBack();
    const gap =
      this.#watch.judge(span, now).gap ?? (setBack === null ? null : { from: setBack, to: now });
    if (gap) this.#openGap("mempool", "not-watching", gap.from, now, gap.to);
    for (const row of this.#tracker.accept(rows, now)) {
      this.#emit("mempool", "transaction", transactionEvent(row), now);
    }
    this.#lateReads = this.#tracker.backlog === 0 ? 0 : this.#lateReads + 1;
    if (gap && gap.to !== null) this.#closeGap("mempool", "not-watching", gap.to, now);
    this.#readAt.mempool = now;
    this.#closeGap("mempool", "read-failed", now, now);
  }

  /** The block whose transactions are to be read next. */
  get nextMined(): MinedEntry | null {
    return this.#mined.next;
  }

  /** `transactions` null: more than a message holds. */
  onMined(entry: MinedEntry, transactions: V1TransactionListItem[] | null, now: number): void {
    // Not when its block left the chain meanwhile, even if it is back: that is another announcement.
    if (this.#mined.take(entry)) {
      this.#emit("mined", "mined", minedEvent(entry.block, transactions), now);
    }
  }

  /** Its transactions could not be read. Tried again, until it has held up the blocks behind it too long. */
  onMinedFailed(entry: MinedEntry, now: number): void {
    if (now - entry.since >= MINED_GIVE_UP_SEC) this.onMined(entry, null, now);
  }

  /** Nothing is left to tell. */
  onMinedDone(now: number): void {
    this.#noticeSilence("mined", now);
    this.#readAt.mined = now;
    this.#closeGap("mined", "read-failed", now, now);
  }

  /** For how long the oldest block has waited for its transactions. */
  minedBehind(now: number): number {
    return now - (this.#mined.next?.since ?? now);
  }

  swapBounds(now: number): { from: number; writtenSince: number } {
    return this.#swaps.bounds(now);
  }

  onSwaps({ swaps, venues }: SwapsRead, now: number): void {
    this.#noticeSilence("swaps", now);
    for (const swap of this.#swaps.accept(swaps, now)) this.#emit("swaps", "swap", swap, now);
    for (const { venue, lastSuccessAt } of venues) {
      if (now - lastSuccessAt >= VENUE_SILENT_SEC) {
        this.#openGap("swaps", "venue-silent", lastSuccessAt, now, null, venue);
      } else this.#closeGap("swaps", "venue-silent", now, now, venue);
    }
    this.#readAt.swaps = now;
    this.#closeGap("swaps", "read-failed", now, now);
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
    if (readAt !== null && now - readAt > readGapSec(channel)) {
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
    venue?: string,
  ): void {
    const key = venue ?? reason;
    if (this.#gaps[channel].has(key)) return;
    const gap = { reason, ...(venue === undefined ? {} : { venue }), from };
    this.#gaps[channel].set(key, gap);
    if (to === null) this.#appendGap({ channel, ...gap, to, reread: REREAD[channel] }, now);
  }

  #closeGap(channel: Channel, reason: GapReason, to: number, now: number, venue?: string): void {
    const key = venue ?? reason;
    const gap = this.#gaps[channel].get(key);
    if (gap === undefined) return;
    this.#gaps[channel].delete(key);
    this.#appendGap({ channel, ...gap, to, reread: REREAD[channel] }, now);
  }

  #appendGap(gap: GapEvent, now: number): void {
    this.#emit(gap.channel, "gap", gap, now);
  }

  /** Before the first blocks there is no client yet, and no chain to state beside an event. */
  #emit(
    channel: Channel,
    type: string,
    data: unknown,
    now: number,
    chain = this.#chain,
    undoneFrom: number | null = null,
  ): void {
    if (chain.length > 0) this.#log.append(channel, type, data, chain, now, undoneFrom);
  }

  #stateOf(channel: Channel, now: number): ChannelState {
    const readAt = this.#readAt[channel] ?? this.startedAt;
    const gaps = [...this.#gaps[channel].values()];
    const heardAt = this.#watch.lastPollAt;
    // Blocks and what is in them are vouched for by our node's tip, which the recorder tells us.
    const watched = channel === "swaps" || (heardAt !== null && now - heardAt <= WATCH_STALE_SEC);
    const read = now - readAt <= readGapSec(channel);
    const vouched = gaps.length === 0 && watched && read && !this.#late(channel, now);
    return { readAt, vouched, gaps };
  }

  /** What we know of but have not announced yet, for longer than usual. */
  #late(channel: Channel, now: number): boolean {
    if (channel === "mempool") return this.#lateReads > 1;
    if (channel === "swaps") return this.#swaps.backlog > 0;
    if (channel === "mined" && this.minedBehind(now) >= BEHIND_DOUBT_SEC) return true;
    return this.#behindSince !== null && now - this.#behindSince >= BEHIND_DOUBT_SEC;
  }

  /** The greeting of a client that continues from `position`. */
  hello(channels: readonly Channel[], position: number, resumed: boolean, now: number): HelloEvent {
    return {
      network: CHAIN_NETWORK,
      channels: Object.fromEntries(
        channels.map((c) => [c, { ...this.#stateOf(c, now), limits: CHANNEL_LIMITS[c] }]),
      ),
      resumed,
      ...(channels.includes("blocks") ? { blocks: refsOf(this.#log.chainAt(position)) } : {}),
      asOf: now,
    };
  }

  /** `watching`: only for clients that watch addresses. */
  heartbeat(
    channels: readonly Channel[],
    now: number,
    watching: Pick<HeartbeatEvent, "addresses" | "pending"> = {},
  ): HeartbeatEvent {
    const tip = this.#chain.at(-1);
    return {
      channels: Object.fromEntries(channels.map((c) => [c, this.#stateOf(c, now)])),
      ...(channels.includes("blocks") && tip ? { tip: refOf(tip) } : {}),
      ...watching,
      asOf: now,
    };
  }
}
