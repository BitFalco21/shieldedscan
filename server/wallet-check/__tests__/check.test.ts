import { describe, expect, it } from "vitest";

import { COMPACT_POOL_NAMES, type BlockShape, type TreeSizes } from "../block-shape";
import { readCompactBlock } from "../compact-block";
import { compareBlocks, type FaultKind } from "../compare";
import { readFrames, readMessage, Unreadable } from "../strict-protobuf";
import { assertAddsUp, expectedBlock, TruthError } from "../truth";
import real from "./real-blocks.json";

/**
 * Four real blocks: a Sprout transaction beside a Sapling one, a Sapling output, Orchard actions and
 * Ironwood actions. Each as our node gives it, without the long fields nothing here reads, and as a
 * public wallet server sent it.
 */
const truth = real.map((r) => expectedBlock(r.node));
const answers = real.map((r) => Buffer.from(r.compact, "base64"));
const read = (answer: Buffer, unknown = new Set<string>()): BlockShape[] =>
  readFrames(answer).map((frame) => readCompactBlock(frame, unknown));
const sent = read(Buffer.concat(answers));

const kinds = (received: readonly BlockShape[]): FaultKind[] => [
  ...new Set(compareBlocks(truth, received).faults.map((f) => f.kind)),
];
const withBlock = (i: number, change: (b: BlockShape) => BlockShape): BlockShape[] =>
  sent.map((b, n) => (n === i ? change(b) : b));
const ironwood = truth.length - 1;
const last = (b: BlockShape) => b.txs.length - 1;

describe("the check on real blocks", () => {
  it("finds nothing wrong in what a good server sent, and had something of every pool to look at", () => {
    const result = compareBlocks(truth, sent);
    expect(result.faults).toEqual([]);
    expect(result).toMatchObject({ blocks: 4, sendsTreeSizes: true });
    for (const part of ["saplingSpends", "sapling", "orchard", "ironwood"] as const)
      expect(
        truth.some((b) => b.txs.some((tx) => tx[part].length > 0)),
        part,
      ).toBe(true);
  });

  it("notices every byte a server could change in a block", () => {
    const unnoticed: string[] = [];
    answers.forEach((answer, i) => {
      for (let at = 0; at < answer.length; at++) {
        const altered = Buffer.from(answer);
        altered[at] = altered[at]! ^ 1;
        const unknown = new Set<string>();
        let received: BlockShape[];
        try {
          received = read(altered, unknown);
        } catch (error) {
          expect(error).toBeInstanceOf(Unreadable);
          continue;
        }
        const clean = compareBlocks([truth[i]!], received).faults.length === 0;
        // A tree size under another number is one not sent, which is allowed; the fee is not compared.
        const allowed =
          unknown.size > 0 ||
          COMPACT_POOL_NAMES.some((p) => received[0]!.treeSizes[p] !== sent[i]!.treeSizes[p]);
        if (clean && !allowed) unnoticed.push(`${truth[i]!.height} byte ${at}`);
      }
    });
    expect(unnoticed).toEqual([]);
  });

  it.each<[string, BlockShape[], FaultKind[]]>([
    ["a block left out", sent.slice(1), ["block-missing"]],
    ["a block twice", [...sent, sent[0]!], ["block-repeated"]],
    ["blocks in another order", [...sent].reverse(), ["block-order"]],
    ["a block nobody asked for", [...sent, { ...sent[0]!, height: 1 }], ["block-not-asked"]],
    ["another chain", withBlock(1, (b) => ({ ...b, hash: "00".repeat(32) })), ["hash"]],
    ["another block before", withBlock(1, (b) => ({ ...b, prevHash: "00" })), ["prev-hash"]],
    ["another time", withBlock(1, (b) => ({ ...b, time: b.time + 1 })), ["time"]],
    [
      "a wrong tree size",
      withBlock(1, (b) => ({ ...b, treeSizes: { ...b.treeSizes, sapling: 5 } })),
      ["tree-size"],
    ],
    [
      "a payment left out",
      withBlock(ironwood, (b) => ({ ...b, txs: b.txs.filter((t) => t.ironwood.length === 0) })),
      ["tx-missing"],
    ],
    [
      "a transaction twice",
      withBlock(ironwood, (b) => ({ ...b, txs: [...b.txs, b.txs[last(b)]!] })),
      ["tx-repeated"],
    ],
    [
      "an invented transaction",
      withBlock(ironwood, (b) => ({ ...b, txs: [...b.txs, { ...b.txs[0]!, txid: "ab" }] })),
      ["tx-unknown"],
    ],
    [
      "a wrong position",
      withBlock(ironwood, (b) => ({
        ...b,
        txs: b.txs.map((t, i) => (i === last(b) ? { ...t, index: 9 } : t)),
      })),
      ["tx-index"],
    ],
    [
      "a note left out",
      withBlock(ironwood, (b) => ({
        ...b,
        txs: b.txs.map((t) => ({ ...t, ironwood: t.ironwood.slice(1) })),
      })),
      ["count"],
    ],
  ])("%s", (_, received, expected) => {
    expect(kinds(received)).toEqual(expected);
  });

  it("calls another order just that, when nothing is missing or changed", () => {
    const twoTxs = truth.findIndex((b) => b.txs.length > 1);
    const both = withBlock(twoTxs, () => truth[twoTxs]!);
    expect(kinds(both)).toEqual([]);
    const turned = withBlock(twoTxs, () => ({
      ...truth[twoTxs]!,
      txs: [...truth[twoTxs]!.txs].reverse(),
    }));
    expect(kinds(turned)).toEqual(["order"]);
  });

  it("lets a server leave out what no wallet key opens, and the sizes of the trees", () => {
    const none = { sapling: null, orchard: null, ironwood: null };
    const received = sent.map((b) => ({ ...b, treeSizes: none }));
    expect(compareBlocks(truth, received)).toMatchObject({ faults: [], sendsTreeSizes: false });
    // The Sprout transaction is in the block and not in the answer.
    expect(truth[0]!.txs.length).toBeGreaterThan(sent[0]!.txs.length);
  });
});

describe("our own side", () => {
  const parentOf = (i: number): TreeSizes => {
    const trees = real[i]!.parentTrees as Partial<Record<string, { size: number }>>;
    const size = (pool: string) => trees[pool]?.size ?? 0;
    return { sapling: size("sapling"), orchard: size("orchard"), ironwood: size("ironwood") };
  };

  it("adds up with the node's own count of notes", () => {
    truth.forEach((block, i) => expect(() => assertAddsUp(block, parentOf(i))).not.toThrow());
  });

  it("is refused when we read a note too few", () => {
    const block = truth[ironwood]!;
    const txs = block.txs.map((t) => ({ ...t, ironwood: t.ironwood.slice(1) }));
    expect(() => assertAddsUp({ ...block, txs }, parentOf(ironwood))).toThrow(TruthError);
  });

  it("is refused when the node shows something this check does not know", () => {
    const node = real[ironwood]!.node;
    expect(() => expectedBlock({ ...node, tx: [{ ...node.tx[0], newpool: {} }] })).toThrow(
      /newpool/,
    );
    expect(() => expectedBlock({ ...node, trees: { ...node.trees, newpool: {} } })).toThrow(
      /newpool/,
    );
    expect(() => expectedBlock({ ...node, trees: undefined })).toThrow(TruthError);
  });
});

describe("the strict reader", () => {
  const schema = { 1: { kind: "number" }, 2: { kind: "bytes", length: 2 } } as const;
  it.each<[string, number[]]>([
    ["a number twice", [0x08, 1, 0x08, 2]],
    ["bytes twice", [0x12, 2, 1, 1, 0x12, 2, 1, 1]],
    ["a wrong length", [0x12, 1, 1]],
    ["a wrong type", [0x0a, 1, 1]],
    ["a cut field", [0x12, 2, 1]],
    ["a cut number", [0x08, 0x80]],
    ["an endless number", [0x08, ...Array<number>(11).fill(0xff)]],
    ["a group", [0x0b]],
    ["field 0", [0x00, 1]],
  ])("refuses %s", (_, bytes) => {
    expect(() => readMessage(Buffer.from(bytes), schema)).toThrow(Unreadable);
  });

  it("refuses a frame that is cut, compressed or longer than what came", () => {
    for (const bytes of [
      [0, 0, 0],
      [1, 0, 0, 0, 0],
      [0, 255, 255, 255, 255, 1],
    ])
      expect(() => readFrames(Buffer.from(bytes))).toThrow(Unreadable);
  });
});
