import type { BlockRef, ChainBlock, ReorgEvent } from "./events";

/** How many of the newest blocks are read and held: deeper than any reorg the index rolls back. */
export const HELD_BLOCKS = 101;

export const refOf = ({ height, hash }: ChainBlock): BlockRef => ({ height, hash });

/** The held chain as it is published, newest first. */
export const refsOf = (chain: readonly ChainBlock[]): BlockRef[] => chain.map(refOf).reverse();

export interface BlockChanges {
  /** Blocks we held that are no longer in the chain. */
  reorg: ReorgEvent | null;
  /** Blocks that joined it, oldest first. */
  added: ChainBlock[];
  /** Nothing connects the two reads, so what lies between them is unknown. */
  skipped: boolean;
}

/**
 * The rows of one read as a chain, oldest first. An empty table or rows that do not link are a read
 * we cannot use, never a chain: read as one, they would announce blocks as gone.
 */
export function chainOf(rows: readonly ChainBlock[]): ChainBlock[] {
  const chain = [...rows].sort((a, b) => a.height - b.height);
  if (chain.length === 0) throw new Error("the index returned no blocks");
  for (let i = 1; i < chain.length; i += 1) {
    const [parent, block] = [chain[i - 1]!, chain[i]!];
    if (block.height !== parent.height + 1 || block.prevHash !== parent.hash) {
      throw new Error(`the index's blocks do not link at height ${block.height}`);
    }
  }
  return chain;
}

/**
 * What changed between the chain we announced and the one just read, both oldest first. Judged by
 * hash alone: equal hashes at one height mean the same chain below it.
 */
export function blockChanges(
  held: readonly ChainBlock[],
  read: readonly ChainBlock[],
): BlockChanges {
  const heldAt = new Map(held.map((b) => [b.height, b.hash]));
  const common = read.findLast((b) => heldAt.get(b.height) === b.hash);
  if (common === undefined) {
    // The next block of a chain whose window has moved on by exactly one length still links.
    const tip = held.at(-1);
    const linked = tip !== undefined && read[0]?.prevHash === tip.hash;
    return linked
      ? { reorg: null, added: [...read], skipped: false }
      : { reorg: null, added: [], skipped: true };
  }
  const removed = held.filter((b) => b.height > common.height);
  return {
    reorg:
      removed.length === 0 ? null : { fromHeight: removed[0]!.height, removed: refsOf(removed) },
    added: read.filter((b) => b.height > common.height),
    skipped: false,
  };
}
