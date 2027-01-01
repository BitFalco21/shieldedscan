import type { PoolName } from "@/domain";

/** The pools whose notes a compact block carries. Sprout's never are: no light wallet reads them. */
export type CompactPool = Exclude<PoolName, "sprout">;

/**
 * What a wallet reads of each pool, in the order the notes join its tree: a new pool in `POOL_NAMES`
 * does not compile until it has a line here.
 */
export const COMPACT_POOLS: Readonly<Record<CompactPool, { treeSizeField: number }>> = {
  sapling: { treeSizeField: 1 },
  orchard: { treeSizeField: 2 },
  ironwood: { treeSizeField: 3 },
};

export const COMPACT_POOL_NAMES = Object.keys(COMPACT_POOLS) as CompactPool[];

/** The parts of a transaction that are compared, each a list in the transaction's own order. */
export const PARTS = ["saplingSpends", "sapling", "orchard", "ironwood"] as const;
export type Part = (typeof PARTS)[number];

/** One spend, output or action: the fields a wallet reads, as lower-case hex in the order of the wire. */
export type Entry = Readonly<Record<string, string>>;

export type Parts = Readonly<Record<Part, readonly Entry[]>>;

export interface BlockTx extends Parts {
  txid: string;
  /** Its position in the block. */
  index: number;
}

export type TreeSizes = Readonly<Record<CompactPool, number | null>>;

/** A block reduced to what is compared, whether our node or a wallet server is the source. */
export interface BlockShape {
  height: number;
  hash: string;
  prevHash: string;
  /** The hash of the full header, where one is sent; compact blocks need none. */
  headerHash: string | null;
  time: number;
  txs: readonly BlockTx[];
  /** After this block. Null where the source does not say. */
  treeSizes: TreeSizes;
}

export const hasShieldedPart = (tx: Parts): boolean => PARTS.some((part) => tx[part].length > 0);

/** Hashes are shown with their bytes reversed; compact blocks send them as they are. */
export const reversedHex = (hex: string): string =>
  Buffer.from(hex, "hex").reverse().toString("hex");
