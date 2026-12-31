import type { BlockRef, ChainBlock } from "./events";

/**
 * Most movements held over all blocks. Reaching it takes far fuller blocks than the chain has; the
 * oldest blocks are then let go, never the newest.
 */
export const MAX_HELD_MOVEMENTS = 300_000;

/** What one transaction did to one address, or to one post-quantum lock. */
export interface Movement {
  key: string;
  txid: string;
  coinbase: boolean;
  receivedZat: number;
  sentZat: number;
}

/** Every movement of one block, as one read found them. */
export interface MovementsRead {
  movements: Movement[];
  /** Inputs whose spent output we do not hold: whose they are is unknown. */
  unresolvedInputs: number;
}

export interface BlockMovements {
  byKey: ReadonlyMap<string, readonly Movement[]>;
  txids: ReadonlySet<string>;
  unresolvedInputs: number;
  size: number;
}

/** The movements of the held chain's blocks, by block hash: a replaced block shares nothing. */
export class Movements {
  /** Null for a block that was let go to stay within the bound. */
  readonly #held = new Map<string, BlockMovements | null>();
  #size = 0;
  /** Moves with every block read. */
  version = 0;

  constructor(private readonly most = MAX_HELD_MOVEMENTS) {}

  /** The oldest block not read yet: read in that order, what is held has no hole. */
  nextMissing(chain: readonly ChainBlock[]): ChainBlock | null {
    return chain.find((b) => !this.#held.has(b.hash)) ?? null;
  }

  /** Undefined when not read yet, null when no longer held. */
  of(hash: string): BlockMovements | null | undefined {
    return this.#held.get(hash);
  }

  /** The newest block up to which every one has been read. */
  through(chain: readonly ChainBlock[]): BlockRef | null {
    const missing = chain.findIndex((b) => !this.#held.has(b.hash));
    const block = missing === -1 ? chain.at(-1) : chain[missing - 1];
    return block === undefined ? null : { height: block.height, hash: block.hash };
  }

  put(hash: string, read: MovementsRead, chain: readonly ChainBlock[]): void {
    const byKey = new Map<string, Movement[]>();
    for (const movement of read.movements) {
      const known = byKey.get(movement.key);
      if (known === undefined) byKey.set(movement.key, [movement]);
      else known.push(movement);
    }
    const size = read.movements.length;
    const txids = new Set(read.movements.map((m) => m.txid));
    this.#held.set(hash, { byKey, txids, unresolvedInputs: read.unresolvedInputs, size });
    this.#size += size;
    this.version += 1;
    this.#trim(chain);
  }

  #trim(chain: readonly ChainBlock[]): void {
    const current = new Set(chain.map((b) => b.hash));
    for (const [hash, held] of this.#held) {
      if (current.has(hash)) continue;
      this.#size -= held?.size ?? 0;
      this.#held.delete(hash);
    }
    for (const { hash } of chain.slice(0, -1)) {
      if (this.#size <= this.most) return;
      const held = this.#held.get(hash);
      if (held === undefined || held === null) continue;
      this.#size -= held.size;
      this.#held.set(hash, null);
    }
  }
}
