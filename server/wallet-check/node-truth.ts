import type { NodeRpcPort } from "../follow";
import type { BlockShape } from "./block-shape";
import { assertAddsUp, expectedBlock, TruthError } from "./truth";

/**
 * Our node's blocks `from` to `to`, each reduced before the next is read: one busy block is megabytes
 * of JSON. Every block is held against the node's own note counts and against the block before it.
 */
export async function readTruth(
  node: Pick<NodeRpcPort, "getBlock">,
  from: number,
  to: number,
): Promise<BlockShape[]> {
  const parent = expectedBlock(await node.getBlock(from - 1));
  const out: BlockShape[] = [];
  let before = parent;
  for (let height = from; height <= to; height++) {
    const block = expectedBlock(await node.getBlock(height));
    if (block.height !== height || block.prevHash !== before.hash)
      throw new TruthError(`block ${height} does not follow the one before`);
    assertAddsUp(block, before.treeSizes);
    out.push(block);
    before = block;
  }
  return out;
}
