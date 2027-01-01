import { createHash } from "node:crypto";

import {
  COMPACT_POOLS,
  COMPACT_POOL_NAMES,
  reversedHex,
  type BlockShape,
  type BlockTx,
  type CompactPool,
  type Entry,
  type TreeSizes,
} from "./block-shape";
import { readMessage, Unreadable, type AnswerBudget, type Schema } from "./strict-protobuf";

/** Field numbers from `compact_formats.proto`, the format every light wallet server sends. */
const HASH_BYTES = 32;
/** The start of a note's ciphertext: all a wallet needs to try its key on it. */
export const COMPACT_CIPHERTEXT_BYTES = 52;

const hash = { kind: "bytes", length: HASH_BYTES } as const;
const number = { kind: "number" } as const;
const many = { kind: "message", many: true } as const;

const BLOCK: Schema = {
  1: number,
  2: number,
  3: hash,
  4: hash,
  5: number,
  6: { kind: "bytes" },
  7: many,
  8: { kind: "message", many: false },
};
const TREE_SIZES: Schema = Object.fromEntries(
  COMPACT_POOL_NAMES.map((pool) => [COMPACT_POOLS[pool].treeSizeField, number]),
);
const TX: Schema = {
  1: number,
  2: hash,
  3: number,
  4: many,
  5: many,
  6: many,
  /** Transparent and post-quantum inputs and outputs, which some servers add, are not compared. */
  7: many,
  8: many,
  9: many,
  10: many,
  11: many,
};
const SPEND: Schema = { 1: hash };
const ciphertext = { kind: "bytes", length: COMPACT_CIPHERTEXT_BYTES } as const;
const OUTPUT: Schema = { 1: hash, 2: hash, 3: ciphertext };
const ACTION: Schema = { 1: hash, 2: hash, 3: hash, 4: ciphertext };

const entry = (
  buf: Buffer,
  schema: Schema,
  names: readonly string[],
  budget: AnswerBudget,
): Entry => {
  const read = readMessage(buf, schema, budget, "note");
  return Object.fromEntries(
    names.map((name, i) => [name, read.bytes(i + 1)?.toString("hex") ?? ""]),
  );
};

export const SPEND_FIELDS = ["nullifier"] as const;
export const OUTPUT_FIELDS = ["commitment", "ephemeralKey", "ciphertext"] as const;
export const ACTION_FIELDS = ["nullifier", "commitment", "ephemeralKey", "ciphertext"] as const;

function readTx(buf: Buffer, budget: AnswerBudget): BlockTx {
  const tx = readMessage(buf, TX, budget, "transaction");
  const txid = tx.bytes(2);
  if (txid === null) throw new Unreadable("a transaction without an id");
  const list = (field: number, schema: Schema, names: readonly string[]): Entry[] =>
    tx.messages(field).map((b) => entry(b, schema, names, budget));
  return {
    txid: reversedHex(txid.toString("hex")),
    // A number that is 0 is not sent.
    index: tx.number(1) ?? 0,
    saplingSpends: list(4, SPEND, SPEND_FIELDS),
    sapling: list(5, OUTPUT, OUTPUT_FIELDS),
    orchard: list(6, ACTION, ACTION_FIELDS),
    ironwood: list(9, ACTION, ACTION_FIELDS),
  };
}

const sha256 = (data: Buffer): Buffer => createHash("sha256").update(data).digest();

/** One compact block. Fields we do not know are noted in `budget`, for us to look at: they are no fault. */
export function readCompactBlock(buf: Buffer, budget: AnswerBudget): BlockShape {
  const block = readMessage(buf, BLOCK, budget, "block");
  const id = block.bytes(3);
  const prev = block.bytes(4);
  const header = block.bytes(6);
  if (id === null || prev === null) throw new Unreadable("a block without its hashes");
  const sizes = readMessage(block.messages(8)[0] ?? Buffer.alloc(0), TREE_SIZES, budget, "sizes");
  return {
    height: block.number(2) ?? 0,
    hash: reversedHex(id.toString("hex")),
    prevHash: reversedHex(prev.toString("hex")),
    // Wallets that find a full header take the hashes from it and not from the two fields above.
    headerHash:
      header === null || header.length === 0
        ? null
        : reversedHex(sha256(sha256(header)).toString("hex")),
    time: block.number(5) ?? 0,
    txs: block.messages(7).map((b) => readTx(b, budget)),
    treeSizes: Object.fromEntries(
      COMPACT_POOL_NAMES.map((p: CompactPool) => [p, sizes.number(COMPACT_POOLS[p].treeSizeField)]),
    ) as TreeSizes,
  };
}
