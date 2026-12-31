import { CHAIN_NETWORK } from "../chain-network";
import type { MempoolKind } from "../mempool-kind";
import type { V1TransactionListItem, V1Transfer } from "../v1/dto";
import type { EndReason } from "./connection";

/** What `GET /v1/stream` sends. Published shapes: rename nothing without a reason. */

export const CHANNELS = ["blocks", "mempool", "mined", "swaps"] as const;
export type Channel = (typeof CHANNELS)[number];
/** The channels this chain has: no protocol swaps testnet coins. */
export const SERVED_CHANNELS: readonly Channel[] = CHANNELS.filter(
  (channel) => channel !== "swaps" || CHAIN_NETWORK === "mainnet",
);
/** What a client gets that names none. The later channels are only for those who ask. */
export const DEFAULT_CHANNELS = ["blocks", "mempool"] as const satisfies readonly Channel[];
/** How a channel is written in an event's id. Published in every id: never change one. */
export const CHANNEL_CODES: Record<Channel, string> = {
  blocks: "b",
  mempool: "m",
  mined: "t",
  swaps: "s",
};

/** A block as the index holds it: enough to announce it and to tell one chain from another. */
export interface ChainBlock {
  height: number;
  hash: string;
  prevHash: string;
  timestamp: number;
  txCount: number;
}

export interface BlockRef {
  height: number;
  hash: string;
}

export interface TransactionEvent {
  txid: string;
  seenAt: number | null;
  sizeBytes: number | null;
  feeZat: number | null;
  feeRateZatPerByte: number | null;
  kind: MempoolKind | null;
  unknowns?: Record<string, "unmeasured">;
}

export interface ReorgEvent {
  /** The lowest height that left the chain. */
  fromHeight: number;
  /** Newest first. */
  removed: BlockRef[];
}

/**
 * `not-watching`: nobody was recording the mempool, or our clock was set back; for blocks, nothing
 * tells us whether our index keeps up. `read-failed`: no answer from our database, or blocks that do
 * not link. `index-behind`: our node has blocks our index lacks. `venue-silent`: a swap protocol has
 * not answered us.
 */
export type GapReason = "not-watching" | "read-failed" | "index-behind" | "venue-silent";

export interface GapEvent {
  channel: Channel;
  reason: GapReason;
  /** With `venue-silent`: which one. */
  venue?: string;
  from: number;
  /** Null while it lasts. */
  to: number | null;
  /** What to read again once it is over. */
  reread: string;
}

/** Why the events before this one cannot be continued from. */
export type ResetReason = "id-not-kept" | "other-channels" | "blocks-skipped";

export interface ResetEvent {
  reason: ResetReason;
  /** After `blocks-skipped`: the newest blocks we hold, newest first. */
  blocks?: BlockRef[];
}

export interface ChannelState {
  /** Our last good read, unix seconds. */
  readAt: number;
  /** False while anything keeps us from saying that the channel is complete. */
  vouched: boolean;
  /** The gaps open now. */
  gaps: { reason: GapReason; venue?: string; from: number }[];
}

export interface HelloEvent {
  /** The chain all of it is about. */
  network: "mainnet" | "testnet";
  channels: Partial<Record<Channel, ChannelState & { limits: string }>>;
  resumed: boolean;
  /** With the `blocks` channel: our chain at this event's place, newest first. */
  blocks?: BlockRef[];
  asOf: number;
}

export interface HeartbeatEvent {
  channels: Partial<Record<Channel, ChannelState>>;
  /** With the `blocks` channel: our newest block. */
  tip?: BlockRef;
  /** To a client that watches addresses: the newest block looked through for them. */
  addresses?: { through: BlockRef | null };
  /** And with the `mempool` channel: how good our view of what is pending is. */
  pending?: PendingState;
  asOf: number;
}

/** A block's transactions, as `/v1/blocks/{heightOrHash}/transactions` lists them. */
export type MinedEvent = { block: BlockRef & { timestamp: number } } & (
  | { transactions: V1TransactionListItem[] }
  /** More than a message holds, or they could not be read: `reread` has them. */
  | { transactions: null; count: number; reread: string }
);

/** A completed swap, as `/v1/crosschain/transfers` lists it. `revised`: told before, now corrected. */
export type SwapEvent = V1Transfer & { revised: boolean };

/** What one transaction did to one watched address. The net is received minus sent. */
export interface AddressMovement {
  /** As the client wrote it. */
  address: string;
  txid: string;
  coinbase: boolean;
  receivedZat: number;
  sentZat: number;
}

/** One for every block, also when nothing moved: that is the difference from not having looked. */
export type AddressesEvent = {
  block: BlockRef & { timestamp: number };
  /** Inputs of the block whose owner we do not know: a spend from a watched address may be one. */
  unresolvedInputs: number;
} & (
  | { movements: AddressMovement[] }
  | {
      /** More than one message holds: none is listed, and `reread` names the addresses that moved. */
      movements: null;
      count: number;
      reread: string[];
    }
);

/** Why we cannot say what is pending. */
export type PendingUnknown = "not-watching" | "read-failed";

export interface PendingState {
  /** Our node's mempool as of this moment, unix seconds; null before we ever read it. */
  asOf: number | null;
  /** Transactions it holds that we have not been able to read whole: any may be a watched address's. */
  unread: number;
  reason?: PendingUnknown;
}

/** What one pending transaction would do to the watched addresses. */
export interface PendingPayment {
  txid: string;
  /** When our node accepted it. */
  seenAt: number | null;
  /** Our node holds it no longer: mined in a block we have yet to read, or dropped. */
  leftAt: number | null;
  /** Inputs whose owner we do not know yet: one may be a watched address's. */
  unresolvedInputs: number;
  movements: Omit<AddressMovement, "txid" | "coinbase">[];
}

/** Everything pending for the watched addresses, each time it changes: it replaces the list before. */
export interface PendingEvent extends PendingState {
  /** Null when we cannot say, for `reason`. */
  transactions: PendingPayment[] | null;
  /** Watched addresses with more pending than fits, left out of the list. */
  omitted: { address: string; transactions: number }[];
}

/** Answers `watch`, or comes by itself when we could not go on from where the client was. */
export interface WatchingEvent {
  /** The command's own `ref`; absent when no command asked. */
  ref?: number;
  addresses: number;
  /** Every block after this one will be told. What the client holds above it is to be dropped. */
  after: BlockRef;
  /** Nothing was skipped since the block the client named, or was last told of. */
  resumed: boolean;
}

export type WatchErrorCode =
  | "invalid_message"
  | "invalid_address"
  | "duplicate_address"
  | "too_many_addresses"
  | "needs_blocks_channel"
  | "busy";

/** A command we did not follow: the list stays as it was. */
export interface WatchErrorEvent {
  ref?: number;
  code: WatchErrorCode;
  message: string;
}

/** The last message on a WebSocket that we end. */
export interface ClosingEvent {
  reason: EndReason;
  retryMs: number;
}

export const REREAD: Record<Channel, string> = {
  blocks: "/v1/blocks",
  mempool: "/v1/mempool/transactions",
  mined: "/v1/transactions",
  swaps: "/v1/crosschain/transfers",
};

/** How many mined transactions our node never listed as pending: counted on mainnet only. */
const NEVER_LISTED = {
  mainnet:
    "About 1% of mined transactions (402 of 39,786 counted on 2026-12-30) were never listed by our node first and are never announced.",
  testnet:
    "Some mined transactions are never listed by our node first and are never announced; how many has not been counted on testnet.",
}[CHAIN_NETWORK];

/** Testnet forgets what left a day ago, and so announces it afresh if it comes back later. */
const RETURNED = {
  mainnet: "One that leaves and returns is not announced again",
  testnet: "One that leaves and returns within a day is not announced again",
}[CHAIN_NETWORK];

/** What each channel cannot promise, said in every `hello`. */
export const CHANNEL_LIMITS: Record<Channel, string> = {
  blocks:
    "A block can still be undone by a reorg: wait for confirmations. A reorg undone between two of our reads, a second apart, is not announced. If our node were cut off from the network, this would look like a quiet chain.",
  mempool: `Our own node's mempool. ${NEVER_LISTED} ${RETURNED}, leaving is not announced, and an event can come after the block that holds the transaction.`,
  mined:
    "Every transaction of every block we announce, up to 200 a block: past that the event says where to read them. What holds for `blocks` holds here.",
  swaps:
    "Completed swaps through the public protocols we follow: a minimum, never all of them. We learn of one minutes after it happened, now and then hours; one we learn of more than three days late is not announced. NEAR Intents states an amount into Zcash that differs slightly from what was paid: we correct it from the chain, usually within ten minutes, and send the swap again with `revised` true.",
};
