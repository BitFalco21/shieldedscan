import type { PaidOutput, SpentOutput, TransparentSide } from "../mempool-transparent";
import type { BlockRef, ChainBlock, PendingEvent, PendingPayment, PendingState } from "./events";
import type { Movements } from "./movements";
import { isWatching, type WatchSpan } from "./watch-span";

/** How long a transaction may take to be read whole before a client is told that it is not. */
export const UNREAD_AFTER_SEC = 5;
/** No good read for this long, and we no longer know what is pending. */
export const PAYMENTS_STALE_SEC = 10;
/** Most movements told in one list; the addresses with the most are left out and named. */
export const MAX_PENDING_TOLD = 200;
/** Most inputs and outputs held in memory; past it a transaction counts as unread. */
export const MAX_HELD_PARTS = 200_000;
/** A block this deep is not expected to be undone: what it mined need not be kept at hand. */
export const KEEP_MINED_BLOCKS = 10;
/** After a start, how long the first list may wait for everything to be read. */
const FIRST_ROUNDS_SEC = 10;

/** A transaction our node holds, or that left it within the last hour. */
export interface HeldRow {
  txid: string;
  firstSeen: number | null;
  goneAt: number | null;
  /** Its transparent side is stored. */
  stored: boolean;
  /** The block of our index that holds it. */
  minedHeight: number | null;
  minedHash: string | null;
  /** Our index has a block above the height our node was at when it left, stored at this time. */
  goneBlockAt: number | null;
}

/** All of one moment. */
export interface HeldRead {
  span: WatchSpan | null;
  rows: HeldRow[];
}

/** Whose an output is and what it holds. `to` null: nobody a single name stands for. */
export interface Owned {
  to: string | null;
  zat: number;
}

interface Entry {
  row: HeldRow;
  /** When we first heard of it. */
  readonly since: number;
  side: { spends: SpentOutput[]; pays: ReadonlyMap<number, Owned>; parts: number } | null;
  /** The owner of each output it spends, as far as known. */
  owners: (Owned | undefined)[];
  unresolved: number;
  /** The place in that list from which the index is asked next. */
  from: number;
  /** Every one was asked about at least once: before that it is not listed, only counted as unread. */
  asked: boolean;
  dropped: boolean;
  /** Reads of it that failed. */
  failures: number;
  byKey: Map<string, { received: number; sent: number }>;
}

/** Outputs of one transaction whose owner is asked of the index. */
export interface Asked {
  txid: string;
  /** Places in the list of what it spends. */
  places: number[];
  outputs: SpentOutput[];
}

/**
 * What is pending, by address. A state and not a list of events: a client is told all of it that is
 * its own each time that changes, so that no message lost or left out can keep a payment standing.
 *
 * A transaction is listed from when our node holds it until a block we have told of holds it, or until
 * our node let go of it and no block did. Between the two it stays listed, with the time it left.
 */
export class PendingPayments {
  readonly #entries = new Map<string, Entry>();
  readonly #byKey = new Map<string, Set<Entry>>();
  #parts = 0;
  /** What this round still has to read, the next one last: the newest transactions first. */
  #loading: Entry[] = [];
  #resolving: Entry[] = [];
  /** Everything found by the first read has been asked about, or has had its time. */
  #complete = false;
  #firstReadAt: number | null = null;
  #span: WatchSpan | null = null;
  #readAt: number | null = null;
  #status: PendingState = { asOf: null, unread: 0 };
  /** Moves whenever a client's list may have changed. */
  #version = 0;
  #chain: readonly ChainBlock[] = [];
  #movementsVersion = -1;
  #through: BlockRef | null = null;
  /** The blocks told whose contents we know, by height, and the transactions that moved anything in them. */
  #toldHashes = new Map<number, string>();
  #toldTxids = new Set<string>();

  constructor(
    private readonly startedAt: number,
    private readonly mostParts = MAX_HELD_PARTS,
  ) {}

  /** Whether there is anything true to say: what is pending, or why we do not know. */
  get ready(): boolean {
    return this.#complete || this.#status.reason !== undefined;
  }

  get state(): PendingState {
    return this.#status;
  }

  get readAt(): number {
    return this.#readAt ?? this.startedAt;
  }

  /** Begins a round: each transaction still lacking something is asked about once in it. */
  onRead({ span, rows }: HeldRead, now: number): void {
    this.#span = span;
    this.#readAt = now;
    const present = new Set<string>();
    for (const row of rows) {
      present.add(row.txid);
      const entry = this.#entries.get(row.txid);
      if (entry === undefined) this.#entries.set(row.txid, blank(row, now));
      else if (!sameRow(entry.row, row)) {
        entry.row = row;
        this.#version += 1;
      }
    }
    for (const [txid, entry] of this.#entries) {
      if (present.has(txid)) continue;
      this.#forgetSide(entry);
      this.#entries.delete(txid);
    }
    for (const entry of this.#entries.values()) {
      const dropped = this.#isDropped(entry.row);
      if (entry.dropped !== dropped) this.#version += 1;
      entry.dropped = dropped;
      if (!this.#isWanted(entry)) this.#forgetSide(entry);
    }
    const wanted = [...this.#entries.values()]
      .filter((e) => this.#isWanted(e))
      .sort((a, b) => b.failures - a.failures);
    this.#loading = wanted.filter((e) => e.side === null && e.row.stored);
    this.#resolving = wanted.filter((e) => e.unresolved > 0);
    this.tick(now);
  }

  /** Nothing is left to ask in this round. */
  get roundOver(): boolean {
    return this.#loading.length === 0 && this.#resolving.length === 0;
  }

  /** Transactions whose stored side is to be read next. One whose read failed goes alone. */
  toLoad(most: number): string[] {
    if (this.#parts >= this.mostParts) this.#loading = [];
    const failed = this.#loading.findLastIndex((e) => e.failures > 0) + 1;
    const from =
      failed === this.#loading.length ? -1 : Math.max(failed, this.#loading.length - most);
    return this.#loading.splice(from).map((e) => e.row.txid);
  }

  onLoaded(txid: string, { spends, pays }: TransparentSide): void {
    const entry = this.#entries.get(txid);
    const parts = spends.length + pays.length;
    if (entry === undefined || entry.side !== null || this.#parts + parts > this.mostParts) return;
    this.#parts += parts;
    entry.side = { spends, pays: new Map(pays.map(ownedOutput)), parts };
    entry.owners = spends.map(() => undefined);
    entry.asked = spends.length === 0;
    this.#sum(entry);
    if (entry.unresolved > 0) this.#resolving.push(entry);
  }

  /**
   * The outputs to ask the index about next, at most `most` and all spent by one transaction, or null.
   * One made by a transaction that is itself pending is found here.
   */
  toResolve(most: number): Asked | null {
    for (let entry = this.#resolving.at(-1); entry; entry = this.#resolving.at(-1)) {
      const { side, owners } = entry;
      const places: number[] = [];
      let found = false;
      let place = side === null ? owners.length : entry.from;
      for (; place < owners.length && places.length < most; place += 1) {
        if (owners[place] !== undefined) continue;
        const [txid, index] = side!.spends[place]!;
        owners[place] = this.#entries.get(txid)?.side?.pays.get(index);
        if (owners[place] === undefined) places.push(place);
        else found = true;
      }
      const over = place >= owners.length;
      entry.from = over ? 0 : place;
      if (over) this.#resolving.pop();
      if (found) this.#sum(entry);
      if (places.length === 0) this.#markAsked(entry);
      else {
        const outputs = places.map((p) => side!.spends[p]!);
        return { txid: entry.row.txid, places, outputs };
      }
    }
    return null;
  }

  onResolved({ txid, places }: Asked, owners: readonly (Owned | null)[]): void {
    const entry = this.#entries.get(txid);
    if (entry === undefined || entry.side === null) return;
    if (owners.some((owner) => owner !== null)) {
      places.forEach((place, i) => (entry.owners[place] ??= owners[i] ?? undefined));
      this.#sum(entry);
    }
    this.#markAsked(entry);
  }

  /** Their read failed: in the rounds to come the others go first. */
  onFailed(txids: readonly string[]): void {
    for (const txid of txids) {
      const entry = this.#entries.get(txid);
      if (entry === undefined) continue;
      entry.failures += 1;
      entry.from = 0;
      this.#resolving = this.#resolving.filter((e) => e !== entry);
    }
  }

  #markAsked(entry: Entry): void {
    if (entry.asked || entry.side === null || entry.from !== 0) return;
    entry.asked = true;
    this.#version += 1;
  }

  /** `over`: everything was asked about; else the round ran out of time. */
  roundDone(over: boolean, now: number): void {
    this.#firstReadAt ??= now;
    if (!this.#complete && (over || now - this.#firstReadAt >= FIRST_ROUNDS_SEC)) {
      this.#complete = true;
      this.#version += 1;
    }
    this.tick(now);
  }

  /** What changes by time alone. */
  tick(now: number): void {
    const reason =
      now - this.readAt > PAYMENTS_STALE_SEC
        ? "read-failed"
        : this.#readAt !== null && !isWatching(this.#span, now)
          ? "not-watching"
          : undefined;
    let unread = 0;
    for (const entry of this.#entries.values()) {
      if (now - entry.since > UNREAD_AFTER_SEC && this.#isUnread(entry)) unread += 1;
    }
    const before = this.#status;
    if (before.reason !== reason || before.unread > 0 !== unread > 0) this.#version += 1;
    const asOf = this.#span?.lastPollAt ?? null;
    this.#status = { asOf, unread, ...(reason === undefined ? {} : { reason }) };
  }

  /**
   * A number that moves whenever a list may have changed, on this chain. `movements` says up to which
   * block the clients have been told, and so what is mined for them.
   */
  versionOn(chain: readonly ChainBlock[], movements: Movements): number {
    if (chain !== this.#chain || movements.version !== this.#movementsVersion) {
      this.#chain = chain;
      this.#movementsVersion = movements.version;
      this.#through = movements.through(chain);
      this.#toldHashes = new Map();
      this.#toldTxids = new Set();
      for (const { height, hash } of chain) {
        const txids = movements.of(hash)?.txids;
        if (!txids) continue;
        this.#toldHashes.set(height, hash);
        for (const txid of txids) this.#toldTxids.add(txid);
      }
      this.#version += 1;
    }
    return this.#version;
  }

  /** All that is pending for these addresses, by key and by name. After `versionOn`. */
  listFor(names: ReadonlyMap<string, string>): PendingEvent {
    if (this.#status.reason !== undefined) {
      return { ...this.#status, transactions: null, omitted: [] };
    }
    const touched = [...names].flatMap(([key, address]) => {
      const entries = [...(this.#byKey.get(key) ?? [])].filter((e) => e.asked && this.#isListed(e));
      return entries.length === 0 ? [] : [{ key, address, entries }];
    });
    touched.sort((a, b) => a.entries.length - b.entries.length);
    const listed = new Map<string, PendingPayment>();
    const omitted: PendingEvent["omitted"] = [];
    let told = 0;
    for (const { key, address, entries } of touched) {
      told += entries.length;
      if (told > MAX_PENDING_TOLD) {
        omitted.push({ address, transactions: entries.length });
        continue;
      }
      for (const entry of entries) {
        const payment = listed.get(entry.row.txid) ?? paymentOf(entry);
        const { received, sent } = entry.byKey.get(key)!;
        payment.movements.push({ address, receivedZat: received, sentZat: sent });
        listed.set(payment.txid, payment);
      }
    }
    const transactions = [...listed.values()].sort(byArrival);
    return { ...this.#status, transactions, omitted };
  }

  /** Not mined up to where the clients were told, and not let go of by our node for good. */
  #isListed({ row, dropped }: Entry): boolean {
    return !dropped && !this.#isMined(row);
  }

  /**
   * The blocks told decide wherever we know what they hold: the row was read up to a second before, and
   * a reorg may have undone its block since.
   */
  #isMined({ txid, minedHeight, minedHash }: HeldRow): boolean {
    if (this.#toldTxids.has(txid)) return true;
    if (minedHeight === null) return false;
    const told = this.#toldHashes.get(minedHeight);
    return told === undefined ? minedHeight <= (this.#through?.height ?? 0) : told === minedHash;
  }

  /**
   * Our node let go of it, our index holds the blocks our node had then, and none has it. One block more
   * proves that: at the same height, ours may still be the one a reorg replaced. Counted from a poll
   * after that block came: a reorg puts a transaction back in the mempool a moment after it takes it
   * out of its block.
   */
  #isDropped({ goneAt, minedHeight, goneBlockAt }: HeldRow): boolean {
    if (goneAt === null || minedHeight !== null || goneBlockAt === null) return false;
    return this.#span !== null && this.#span.lastPollAt > goneBlockAt;
  }

  #isWanted({ row, dropped }: Entry): boolean {
    const deep = (this.#through?.height ?? 0) - KEEP_MINED_BLOCKS;
    return !(row.minedHeight !== null && row.minedHeight <= deep) && !dropped;
  }

  #isUnread(entry: Entry): boolean {
    const lacking = entry.side === null || entry.unresolved > 0;
    return lacking && entry.row.goneAt === null && this.#isListed(entry);
  }

  #sum(entry: Entry): void {
    this.#unlink(entry);
    const { byKey } = entry;
    byKey.clear();
    const add = (owned: Owned | undefined, side: "received" | "sent") => {
      if (owned === undefined || owned.to === null) return;
      const sum = byKey.get(owned.to) ?? { received: 0, sent: 0 };
      sum[side] += owned.zat;
      byKey.set(owned.to, sum);
    };
    for (const output of entry.side!.pays.values()) add(output, "received");
    for (const owner of entry.owners) add(owner, "sent");
    entry.unresolved = entry.owners.filter((owner) => owner === undefined).length;
    for (const key of byKey.keys()) {
      const entries = this.#byKey.get(key) ?? new Set();
      this.#byKey.set(key, entries.add(entry));
    }
    this.#version += 1;
  }

  #unlink(entry: Entry): void {
    for (const key of entry.byKey.keys()) {
      const entries = this.#byKey.get(key)!;
      entries.delete(entry);
      if (entries.size === 0) this.#byKey.delete(key);
    }
  }

  #forgetSide(entry: Entry): void {
    if (entry.side === null) return;
    this.#unlink(entry);
    this.#parts -= entry.side.parts;
    Object.assign(entry, { side: null, owners: [], unresolved: 0, from: 0, byKey: new Map() });
    entry.asked = false;
    this.#version += 1;
  }
}

const blank = (row: HeldRow, since: number): Entry => ({
  row,
  since,
  side: null,
  owners: [],
  unresolved: 0,
  from: 0,
  asked: false,
  dropped: false,
  failures: 0,
  byKey: new Map(),
});

const sameRow = (a: HeldRow, b: HeldRow): boolean =>
  a.goneAt === b.goneAt &&
  a.minedHeight === b.minedHeight &&
  a.minedHash === b.minedHash &&
  a.goneBlockAt === b.goneBlockAt &&
  a.firstSeen === b.firstSeen &&
  a.stored === b.stored;

const ownedOutput = ([index, to, zat]: PaidOutput): [number, Owned] => [index, { to, zat }];

function paymentOf({ row, unresolved: unresolvedInputs }: Entry): PendingPayment {
  const { txid, firstSeen: seenAt, goneAt: leftAt } = row;
  return { txid, seenAt, leftAt, unresolvedInputs, movements: [] };
}

const byArrival = (a: PendingPayment, b: PendingPayment): number =>
  (a.seenAt ?? 0) - (b.seenAt ?? 0) || (a.txid < b.txid ? -1 : 1);
