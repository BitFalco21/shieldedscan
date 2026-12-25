import { blockSummaryOf, classifySearchQuery, type BlockSummary } from "@/domain";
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
  return stored ?? fromNode(idOrHeight, node);
}

/**
 * A block from the node, or undefined when it is not in the chain: the node can still hold, and
 * return by hash, a block a reorg replaced. Its height would then name the replacing block.
 */
export async function fromNode<B extends BlockRef>(
  idOrHeight: string,
  node: { getBlock(idOrHeight: string): Promise<B | undefined> },
): Promise<B | undefined> {
  const block = await node.getBlock(idOrHeight);
  if (block === undefined || classifySearchQuery(idOrHeight).type !== "hash64") return block;
  const current = await node.getBlock(String(block.height));
  return current?.hash === block.hash ? block : undefined;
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

/**
 * The block a height or a hash names, as a list row states it, or undefined when no block has it.
 *
 * The index answers from a few small reads. The node sends a block with every transaction in it, so
 * it is asked only for what the index does not hold or cannot state exactly.
 */
export async function findBlockSummary(
  idOrHeight: string,
  index: Pick<ChainIndexStore, "blockAt" | "blockHeightByHash" | "blockSummaries"> | undefined,
  node: { getBlock(idOrHeight: string): Promise<Parameters<typeof blockSummaryOf>[0] | undefined> },
): Promise<BlockSummary | undefined> {
  const stored = index
    ? await summaryFromIndex(idOrHeight, index).catch(() => undefined)
    : undefined;
  if (stored) return stored;
  const block = await fromNode(idOrHeight, node);
  return block && blockSummaryOf(block);
}

async function summaryFromIndex(
  idOrHeight: string,
  index: Pick<ChainIndexStore, "blockAt" | "blockHeightByHash" | "blockSummaries">,
): Promise<BlockSummary | undefined> {
  const ref = await fromIndex(idOrHeight, index);
  if (!ref) return undefined;
  const row = (await index.blockSummaries(ref.height, ref.height))?.[0];
  // Another block took the height between the two reads: let the node say which one is there.
  return row?.hash === ref.hash ? row : undefined;
}
