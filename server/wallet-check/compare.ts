import {
  COMPACT_POOL_NAMES,
  hasShieldedPart,
  PARTS,
  type BlockShape,
  type BlockTx,
  type Part,
} from "./block-shape";

/**
 * What differs, never why. Two kinds are less than obvious. The Rust wallet library (0.26.0, tried
 * with its own database) refuses a block that does not say how large each pool's tree is (`no-tree-size`),
 * and adds notes to its tree in the order they arrive: in another `order` it ends with a wrong tree and
 * does not notice. Transactions may change places when no pool's notes do.
 */
export type FaultKind =
  | "block-missing"
  | "block-repeated"
  | "block-not-asked"
  | "block-order"
  | "hash"
  | "prev-hash"
  | "time"
  | "tree-size"
  | "no-tree-size"
  | "tx-missing"
  | "tx-unknown"
  | "tx-repeated"
  | "tx-index"
  | "count"
  | "value"
  | "order";

export interface Fault {
  height: number;
  kind: FaultKind;
  txid?: string;
  /** Which field, for `value` and `count`: `ironwood[3].nullifier`. */
  field?: string;
  expected?: string;
  received?: string;
}

export interface Comparison {
  faults: Fault[];
  /** Blocks compared. */
  blocks: number;
  /** Transactions with a shielded part that the blocks hold. */
  shieldedTxs: number;
}

function comparePart(
  height: number,
  txid: string,
  part: Part,
  want: BlockTx,
  got: BlockTx,
): Fault[] {
  const a = want[part];
  const b = got[part];
  if (a.length !== b.length)
    return [
      {
        height,
        kind: "count",
        txid,
        field: part,
        expected: `${a.length}`,
        received: `${b.length}`,
      },
    ];
  return a.flatMap((entry, i) =>
    Object.keys(entry)
      .filter((name) => entry[name] !== b[i]![name])
      .map((name): Fault => ({
        height,
        kind: "value",
        txid,
        field: `${part}[${i}].${name}`,
        expected: entry[name]!,
        received: b[i]![name] ?? "",
      })),
  );
}

function compareTxs(want: BlockShape, got: BlockShape): Fault[] {
  const { height } = want;
  const faults: Fault[] = [];
  const wanted = new Map(want.txs.map((tx) => [tx.txid, tx]));
  const sent = new Map<string, BlockTx>();
  for (const tx of got.txs) {
    if (sent.has(tx.txid)) faults.push({ height, kind: "tx-repeated", txid: tx.txid });
    else if (!wanted.has(tx.txid)) faults.push({ height, kind: "tx-unknown", txid: tx.txid });
    else sent.set(tx.txid, tx);
  }
  for (const tx of want.txs) {
    const mine = sent.get(tx.txid);
    if (mine === undefined) {
      // Servers may leave out a transaction that no wallet key can open.
      if (hasShieldedPart(tx)) faults.push({ height, kind: "tx-missing", txid: tx.txid });
      continue;
    }
    if (mine.index !== tx.index)
      faults.push({
        height,
        kind: "tx-index",
        txid: tx.txid,
        expected: `${tx.index}`,
        received: `${mine.index}`,
      });
    faults.push(...PARTS.flatMap((part) => comparePart(height, tx.txid, part, tx, mine)));
  }
  for (const pool of COMPACT_POOL_NAMES) {
    const notes = (txs: readonly BlockTx[]): string[] =>
      txs.filter((tx) => tx[pool].length > 0).map((tx) => tx.txid);
    const arrived = notes([...sent.values()]);
    const inBlock = notes(want.txs.filter((tx) => sent.has(tx.txid)));
    const firstMoved = arrived.findIndex((txid, i) => txid !== inBlock[i]);
    if (firstMoved !== -1)
      faults.push({
        height,
        kind: "order",
        field: pool,
        expected: inBlock[firstMoved] ?? "",
        received: arrived[firstMoved]!,
      });
  }
  return faults;
}

function compareBlock(want: BlockShape, got: BlockShape): Fault[] {
  const { height } = want;
  // Another block altogether: to list all that differs in it would say nothing more.
  if (got.hash !== want.hash)
    return [{ height, kind: "hash", expected: want.hash, received: got.hash }];
  const faults: Fault[] = [];
  if (got.prevHash !== want.prevHash)
    faults.push({ height, kind: "prev-hash", expected: want.prevHash, received: got.prevHash });
  if (got.time !== want.time)
    faults.push({ height, kind: "time", expected: `${want.time}`, received: `${got.time}` });
  for (const pool of COMPACT_POOL_NAMES) {
    const size = got.treeSizes[pool];
    // A size of 0 is not sent at all, so nothing is missing from a tree that is still empty.
    if (size === null && want.treeSizes[pool] !== 0)
      faults.push({ height, kind: "no-tree-size", field: pool });
    else if (size !== null && size !== want.treeSizes[pool])
      faults.push({
        height,
        kind: "tree-size",
        field: pool,
        expected: `${want.treeSizes[pool]}`,
        received: `${size}`,
      });
  }
  return [...faults, ...compareTxs(want, got)];
}

/** Holds what a server sent against our node, block by block, in the order it came. */
export function compareBlocks(
  expected: readonly BlockShape[],
  received: readonly BlockShape[],
): Comparison {
  const faults: Fault[] = [];
  const wanted = new Map(expected.map((b) => [b.height, b]));
  const sent = new Set<number>();
  let highest = -1;
  for (const got of received) {
    const { height } = got;
    const want = wanted.get(height);
    if (want === undefined) faults.push({ height, kind: "block-not-asked" });
    else if (sent.has(height)) faults.push({ height, kind: "block-repeated" });
    else {
      sent.add(height);
      if (height < highest) faults.push({ height, kind: "block-order" });
      highest = Math.max(highest, height);
      faults.push(...compareBlock(want, got));
    }
  }
  for (const { height } of expected)
    if (!sent.has(height)) faults.push({ height, kind: "block-missing" });
  return {
    faults,
    blocks: expected.length,
    shieldedTxs: expected.reduce((n, b) => n + b.txs.filter(hasShieldedPart).length, 0),
  };
}
