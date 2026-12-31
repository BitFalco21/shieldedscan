import type { V1TransactionListItem } from "../v1/dto";
import type { ChainBlock, MinedEvent } from "./events";

/** More than four times the fullest of 20,000 blocks. */
export const MAX_MINED_LISTED = 200;
/** A block whose transactions cannot be read for this long is told without them: others wait behind it. */
export const MINED_GIVE_UP_SEC = 60;

/** One `block` event whose transactions are still to be told. */
export interface MinedEntry {
  readonly block: ChainBlock;
  readonly since: number;
}

/**
 * The blocks announced whose transactions are not yet. An entry is one announcement, not one block: a
 * block undone and put back is announced twice and owes its transactions twice, and a read begun for
 * the first is no answer to the second.
 */
export class MinedQueue {
  #entries: MinedEntry[] = [];

  joined(block: ChainBlock, now: number): void {
    this.#entries.push({ block, since: now });
  }

  undone(fromHeight: number): void {
    this.#entries = this.#entries.filter((e) => e.block.height < fromHeight);
  }

  clear(): void {
    this.#entries = [];
  }

  /** The oldest, so that they are told in the order of their blocks. */
  get next(): MinedEntry | null {
    return this.#entries[0] ?? null;
  }

  /** Takes it out; false when it left the queue while it was being read. */
  take(entry: MinedEntry): boolean {
    if (this.#entries[0] !== entry) return false;
    this.#entries.shift();
    return true;
  }
}

/** `transactions` null: too many to list, or not to be read. */
export function minedEvent(
  { height, hash, timestamp, txCount }: ChainBlock,
  transactions: V1TransactionListItem[] | null,
): MinedEvent {
  const block = { height, hash, timestamp };
  if (transactions !== null) return { block, transactions };
  const reread = `/v1/blocks/${hash}/transactions`;
  return { block, transactions: null, count: txCount, reread };
}
