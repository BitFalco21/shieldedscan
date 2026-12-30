import { isOneOf, MEMPOOL_WAIT_KINDS } from "@/domain";
import { entryFeeRateZatPerByte } from "../chain-stats";
import type { TransactionEvent } from "./events";

/** Rows our recorder first listed this recently are read again every second. */
export const PENDING_WINDOW_SEC = 120;
/** A clock set back by less than this still leaves every new row inside the window. */
const CLOCK_SLACK_SEC = 30;
/** How long a transaction waits for its privacy kind, which the recorder learns a moment later. */
export const KIND_WAIT_SEC = 5;
/** Most transactions announced per read: a flood is spread out rather than pushing clients off. */
export const MAX_ANNOUNCED_PER_READ = 200;

/** A row of `mempool_tx`, as the stream reads it. */
export interface PendingRow {
  txid: string;
  firstSeen: number | null;
  firstPolledAt: number;
  sizeBytes: number | null;
  feeZat: number | null;
  kind: string | null;
}

export function transactionEvent(row: PendingRow): TransactionEvent {
  const { txid, firstSeen: seenAt, sizeBytes, feeZat } = row;
  const rate =
    sizeBytes === null || feeZat === null
      ? null
      : entryFeeRateZatPerByte({ fee: feeZat / 1e8, size: sizeBytes });
  const event: TransactionEvent = {
    txid,
    seenAt,
    sizeBytes,
    feeZat,
    // Significant digits, as in `/v1/mempool/transactions`: a tiny rate must not round to 0.
    feeRateZatPerByte: rate === null ? null : Number(rate.toPrecision(6)),
    kind: isOneOf(MEMPOOL_WAIT_KINDS, row.kind ?? "")
      ? (row.kind as TransactionEvent["kind"])
      : null,
  };
  const unknown = Object.entries(event).filter(([, value]) => value === null);
  return unknown.length === 0
    ? event
    : { ...event, unknowns: Object.fromEntries(unknown.map(([key]) => [key, "unmeasured"])) };
}

/**
 * Which rows of each read are new. Every row is announced once: the same rows come back on every
 * read for two minutes, and the first read after a start only marks what was there before us.
 */
export class PendingTracker {
  /** txid to when it was first listed; forgotten once no read can return it. */
  readonly #seen = new Map<string, number>();
  readonly #waiting = new Map<string, { row: PendingRow; since: number }>();
  #windowStart = 0;
  #setBackFrom: number | null = null;
  #primed = false;
  #backlog = 0;

  /** Transactions the last read left for the next one, because it had announced its fill. */
  get backlog(): number {
    return this.#backlog;
  }

  /**
   * Where the next read starts. It does not follow a clock that slips back a little, or old rows
   * would repeat. Once the clock is set back further, new rows would stay before it unseen, so it
   * starts over as after a restart.
   */
  windowStart(now: number): number {
    const start = now - PENDING_WINDOW_SEC;
    if (this.#windowStart > start + CLOCK_SLACK_SEC) {
      this.#windowStart = start;
      this.#primed = false;
      this.#setBackFrom = start;
    } else this.#windowStart = Math.max(this.#windowStart, start);
    return this.#windowStart;
  }

  /** Since when arrivals may have been passed over by the last `accept`, or null. Told once. */
  takeSetBack(): number | null {
    const from = this.#setBackFrom;
    this.#setBackFrom = null;
    return from;
  }

  /** The rows to announce now, oldest first. */
  accept(rows: readonly PendingRow[], now: number): PendingRow[] {
    for (const row of [...rows].sort(byArrival)) {
      const waiting = this.#waiting.get(row.txid);
      if (waiting) waiting.row = row;
      else if (this.#primed && !this.#seen.has(row.txid)) {
        this.#waiting.set(row.txid, { row, since: now });
      }
      this.#seen.set(row.txid, row.firstPolledAt);
    }
    this.#primed = true;
    for (const [txid, polledAt] of this.#seen) {
      if (polledAt < this.#windowStart) this.#seen.delete(txid);
    }
    const ready: PendingRow[] = [];
    this.#backlog = 0;
    for (const [txid, { row, since }] of this.#waiting) {
      if (row.kind === null && now - since < KIND_WAIT_SEC) continue;
      if (ready.length === MAX_ANNOUNCED_PER_READ) {
        this.#backlog += 1;
        continue;
      }
      ready.push(row);
      this.#waiting.delete(txid);
    }
    return ready;
  }
}

const byArrival = (a: PendingRow, b: PendingRow): number =>
  a.firstPolledAt - b.firstPolledAt ||
  (a.firstSeen ?? 0) - (b.firstSeen ?? 0) ||
  (a.txid < b.txid ? -1 : 1);
