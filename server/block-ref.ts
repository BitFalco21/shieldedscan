import { classifySearchQuery } from "@/domain";
import type { ChainIndexStore } from "./chain-index-store";

/** Which block a request names: enough to page its transactions or to say it exists. */
export interface BlockRef {
  height: number;
  hash: string;
}

/**
 * The block a height or a hash names, or undefined when no block has it.
 *
 * The index answers with one key lookup; the node would send the whole block for the same two
 * fields. The node is asked only for what the index does not hold: a block it has not stored yet,
 * an identifier that names nothing (which only the node can say), or any read the index fails.
 */
export async function findBlockRef(
  idOrHeight: string,
  index: Pick<ChainIndexStore, "blockAt" | "blockHeightByHash"> | undefined,
  node: { getBlock(idOrHeight: string): Promise<BlockRef | undefined> },
): Promise<BlockRef | undefined> {
  const stored = index ? await fromIndex(idOrHeight, index).catch(() => undefined) : undefined;
  return stored ?? node.getBlock(idOrHeight);
}

async function fromIndex(
  idOrHeight: string,
  index: Pick<ChainIndexStore, "blockAt" | "blockHeightByHash">,
): Promise<BlockRef | undefined> {
  const id = classifySearchQuery(idOrHeight);
  if (id.type === "height") {
    const row = await index.blockAt(id.height);
    return row && { height: row.pools.height, hash: row.pools.hash };
  }
  if (id.type === "hash64") {
    const height = await index.blockHeightByHash(id.hash);
    return height === null ? undefined : { height, hash: id.hash };
  }
  return undefined;
}
