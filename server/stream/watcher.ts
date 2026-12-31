import { createHash } from "node:crypto";
import { refOf } from "./blocks";
import type { AddressesEvent, ChainBlock, PendingEvent, WatchingEvent } from "./events";
import type { BlockMovements, Movements } from "./movements";
import type { PendingPayments } from "./payments";
import type { WatchCommand } from "./watch-command";

/**
 * Most movements told to one client in one block. The fullest of 20,000 blocks held 199 over all
 * addresses; past this the client is told which addresses to read again, never part of a list.
 */
export const MAX_TOLD = 200;

/** Commands that may wait for an answer. More come only from a client that reads none of them. */
const MAX_WAITING = 4;

/** A long list is not followed by another sooner than this: a busy address has it change every second. */
export const PENDING_EVERY_MS = 2_000;
const LONG_LIST = 4_096;

export type WatcherMessage =
  | { type: "watching"; data: WatchingEvent }
  | { type: "addresses"; data: AddressesEvent }
  | { type: "pending"; data: PendingEvent };

/**
 * What one connection watches, and how far it has been told. Asked for its next message only once the
 * client has every logged event, so that a `block` or a `reorg` always comes before its `addresses`,
 * and today's chain is the client's chain.
 */
export class Watcher {
  /** What an address's movements are found by, to the address as the client wrote it. */
  #names: ReadonlyMap<string, string> = new Map();
  /** The height up to which it has been told, or null when that is unknown. */
  #told: number | null = null;
  /** The highest block that no reorg told on this connection has undone. */
  #intact = Infinity;
  readonly #commands: WatchCommand[] = [];
  /** What the last list was made from, and what it said; null when it owes one whatever it says. */
  #pendingFrom: number | null = null;
  #pendingSaid: string | null = null;
  /** Until when the next one waits. */
  #pendingWaits = 0;
  /** The list last told says what is pending now. */
  #pendingHolds = false;

  /** `payments`: what is pending, for a client that has the `mempool` channel. */
  constructor(
    private readonly payments: PendingPayments | null = null,
    private readonly clock: () => number = Date.now,
  ) {}

  /** The list last asked for, whether or not it has been answered. */
  get names(): ReadonlyMap<string, string> {
    return this.#commands.at(-1)?.names ?? this.#names;
  }

  get watching(): boolean {
    return this.#names.size > 0;
  }

  /** After a `next` that had nothing: whether the client's list of what is pending is the current one. */
  get pendingHolds(): boolean {
    return this.#pendingHolds;
  }

  /**
   * Held until the client has every logged event: a reorg on its way to it may undo its `after`. False
   * when too many wait already.
   */
  ask(command: WatchCommand): boolean {
    if (this.#commands.length >= MAX_WAITING) return false;
    this.#commands.push(command);
    return true;
  }

  /**
   * The client is being told that the blocks from this height up left the chain, and drops what it
   * holds from them. Any that come back must be told again, though their hashes are the same.
   */
  undone(fromHeight: number): void {
    this.#intact = Math.min(this.#intact, fromHeight - 1);
    if (this.#told !== null) this.#told = Math.min(this.#told, fromHeight - 1);
  }

  /** The next message for this client, or null when there is none for now. */
  next(chain: readonly ChainBlock[], movements: Movements): WatcherMessage | null {
    this.#pendingHolds = false;
    if (chain.length === 0) return null;
    const command = this.#commands.shift();
    if (command !== undefined) return this.#obey(command, chain);
    if (!this.watching) return null;

    const oldest = chain[0]!.height;
    if (this.#told === null || this.#told < oldest - 1) return this.#startOver(chain);
    const block = chain[this.#told + 1 - oldest];
    if (block === undefined) return this.#pending(chain, movements);
    const held = movements.of(block.hash);
    // That we do not know what is pending can be said at any time.
    if (held === undefined) return this.#unknown ? this.#pending(chain, movements) : null;
    if (held === null) return this.#startOver(chain);
    this.#told = block.height;
    return { type: "addresses", data: this.#toldOf(block, held) };
  }

  get #unknown(): boolean {
    return this.payments?.state.reason !== undefined;
  }

  /**
   * All that is pending for its addresses, when that changed. Only once it was told of every block, and
   * once we know what every block did: a payment leaves this list for a block, and must be in the one
   * before it is out of the other, and never in both.
   */
  #pending(chain: readonly ChainBlock[], movements: Movements): WatcherMessage | null {
    if (this.payments === null) return null;
    const version = this.payments.versionOn(chain, movements);
    if (version === this.#pendingFrom) {
      this.#pendingHolds = true;
      return null;
    }
    if (!this.payments.ready) return null;
    if (!this.#unknown && movements.nextMissing(chain) !== null) return null;
    const now = this.clock();
    if (this.#pendingSaid !== null && now < this.#pendingWaits) return null;
    this.#pendingFrom = version;
    const data = this.payments.listFor(this.#names);
    const { transactions, omitted, reason, unread } = data;
    const list = JSON.stringify([transactions, omitted, reason, unread > 0]);
    const said = createHash("sha1").update(list).digest("base64");
    this.#pendingHolds = said === this.#pendingSaid;
    if (this.#pendingHolds) return null;
    this.#pendingSaid = said;
    this.#pendingWaits = list.length > LONG_LIST ? now + PENDING_EVERY_MS : 0;
    return { type: "pending", data };
  }

  #obey({ names, after, ref }: WatchCommand, chain: readonly ChainBlock[]): WatcherMessage {
    const oldest = chain[0]!.height;
    const from =
      after === null
        ? this.watching
          ? this.#told
          : null
        : chain.some((b) => b.height === after.height && b.hash === after.hash)
          ? Math.min(after.height, Math.max(this.#intact, oldest))
          : null;
    this.#names = names;
    const resumed = from !== null && from >= oldest;
    this.#told = resumed ? from : chain.at(-1)!.height;
    return this.#watching(chain, resumed, ref);
  }

  /** What lies between where the client was and our newest block can no longer be told. */
  #startOver(chain: readonly ChainBlock[]): WatcherMessage {
    this.#told = chain.at(-1)!.height;
    return this.#watching(chain, false, null);
  }

  /** A fresh list of what is pending follows each of these. */
  #watching(chain: readonly ChainBlock[], resumed: boolean, ref: number | null): WatcherMessage {
    this.#pendingFrom = null;
    this.#pendingSaid = null;
    const after = refOf(chain[this.#told! - chain[0]!.height]!);
    const answer = { addresses: this.#names.size, after, resumed };
    return { type: "watching", data: ref === null ? answer : { ref, ...answer } };
  }

  #toldOf({ height, hash, timestamp }: ChainBlock, held: BlockMovements): AddressesEvent {
    const moved = [...this.#names].flatMap(([key, address]) => {
      const movements = held.byKey.get(key);
      return movements === undefined ? [] : [{ address, movements }];
    });
    const count = moved.reduce((sum, { movements }) => sum + movements.length, 0);
    const block = { height, hash, timestamp };
    const { unresolvedInputs } = held;
    if (count > MAX_TOLD) {
      const reread = moved.map(({ address }) => address);
      return { block, movements: null, count, reread, unresolvedInputs };
    }
    return {
      block,
      movements: moved.flatMap(({ address, movements }) =>
        movements.map(({ txid, coinbase, receivedZat, sentZat }) => ({
          address,
          txid,
          coinbase,
          receivedZat,
          sentZat,
        })),
      ),
      unresolvedInputs,
    };
  }
}
