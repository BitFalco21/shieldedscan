import { describe, expect, it } from "vitest";

import { COMPACT_POOL_NAMES, type BlockShape, type TreeSizes } from "../block-shape";
import { readCompactBlock } from "../compact-block";
import { compareBlocks, type FaultKind } from "../compare";
import { AnswerBudget, readFrames, readMessage, Unreadable } from "../strict-protobuf";
import { assertAddsUp, expectedBlock, TruthError } from "../truth";
import real from "./real-blocks.json";

/**
 * Four real blocks: a Sprout transaction beside a Sapling one, a Sapling output, Orchard actions and
 * Ironwood actions. Each as our node gives it, without the long fields nothing here reads, and as a
 * public wallet server sent it.
 */
const truth = real.map((r) => expectedBlock(r.node));
const answers = real.map((r) => Buffer.from(r.compact, "base64"));
const read = (answer: Buffer, budget = new AnswerBudget()): BlockShape[] =>
  readFrames(answer).map((frame) => readCompactBlock(frame, budget));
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
    expect(result.range).toEqual({ from: truth[0]!.height, to: truth.at(-1)!.height });
    for (const part of ["saplingSpends", "sapling", "orchard", "ironwood"] as const)
      expect(
        truth.some((b) => b.txs.some((tx) => tx[part].length > 0)),
        part,
      ).toBe(true);
  });

  it("notices every other value of every byte in a block", () => {
    const unnoticed: string[] = [];
    answers.forEach((answer, i) => {
      const altered = Buffer.from(answer);
      for (let at = 0; at < answer.length; at++) {
        for (let change = 1; change < 256; change++) {
          altered[at] = answer[at]! ^ change;
          let received: BlockShape[];
          try {
            received = read(altered);
          } catch (error) {
            if (!(error instanceof Unreadable)) throw error;
            continue;
          }
          if (compareBlocks([truth[i]!], received).faults.length === 0)
            unnoticed.push(`${truth[i]!.height} byte ${at} changed by ${change}`);
        }
        altered[at] = answer[at]!;
      }
    });
    expect(unnoticed).toEqual([]);
  }, 60_000);

  it.each<[string, BlockShape[], FaultKind[]]>([
    ["a block left out", sent.slice(1), ["block-missing"]],
    ["a block twice", [...sent, sent[0]!], ["block-repeated"]],
    ["blocks in another order", [...sent].reverse(), ["block-order"]],
    ["a block nobody asked for", [...sent, { ...sent[0]!, height: 1 }], ["block-not-asked"]],
    ["another chain", withBlock(1, (b) => ({ ...b, hash: "00".repeat(32) })), ["hash"]],
    ["another block before", withBlock(1, (b) => ({ ...b, prevHash: "00" })), ["prev-hash"]],
    [
      "a full header of another block",
      withBlock(1, (b) => ({ ...b, headerHash: "00".repeat(32) })),
      ["header"],
    ],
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

  describe("another order of the transactions", () => {
    const block = truth[ironwood]!;
    const withNotes = block.txs.find((t) => t.ironwood.length > 0)!;
    const second = { ...withNotes, txid: "cd".repeat(32), index: block.txs.length };
    const last = { txid: "ef".repeat(32), index: block.txs.length + 1, ironwood: [] };
    const without = { ...withNotes, ...last };
    const want = { ...block, txs: [...block.txs, second, without] };
    const turned = { ...want, txs: [...want.txs].reverse() };

    it("is a fault when it moves notes: a wallet adds them to its tree as they come", () => {
      const { faults } = compareBlocks([want], [turned]);
      expect(faults).toMatchObject([{ kind: "order", field: "ironwood" }]);
    });

    it("is none when no pool's notes change places", () => {
      const moved = { ...want, txs: [without, ...block.txs, second] };
      expect(compareBlocks([want], [moved]).faults).toEqual([]);
    });
  });

  it("names every tree whose size is not sent, and none that is still empty", () => {
    const none = { sapling: null, orchard: null, ironwood: null };
    const { faults } = compareBlocks(
      truth,
      sent.map((b) => ({ ...b, treeSizes: none })),
    );
    const trees = truth.flatMap((b) => COMPACT_POOL_NAMES.filter((p) => b.treeSizes[p] !== 0));
    expect(trees.length).toBeLessThan(truth.length * COMPACT_POOL_NAMES.length);
    expect(faults.map((f) => `${f.kind} ${f.field}`)).toEqual(
      trees.map((t) => `no-tree-size ${t}`),
    );
  });

  it("lets a server leave out what no wallet key opens", () => {
    expect(compareBlocks(truth, sent).faults).toEqual([]);
    // The Sprout transaction is in the block and not in the answer.
    expect(truth[0]!.txs.length).toBeGreaterThan(sent[0]!.txs.length);
  });
});

/** A frame that holds the block of `answer` and `more` after it. */
const withMore = (answer: Buffer, more: Buffer): Buffer => {
  const body = Buffer.concat([answer.subarray(5), more]);
  const head = Buffer.alloc(5);
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
};
const varint = (n: number): number[] =>
  n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))];

describe("what a server adds to a block", () => {
  const answer = answers[ironwood]!;

  it("is a fault when it is a header that belongs to another block: wallets believe it first", () => {
    const header = Buffer.from([0x32, 4, 1, 2, 3, 4]);
    const { faults } = compareBlocks([truth[ironwood]!], read(withMore(answer, header)));
    expect(faults.map((f) => f.kind)).toEqual(["header"]);
    const empty = read(withMore(answer, Buffer.from([0x32, 0])));
    expect(compareBlocks([truth[ironwood]!], empty).faults).toEqual([]);
  });

  it("is noted and no fault when it is a field we do not know", () => {
    const budget = new AnswerBudget();
    const received = read(withMore(answer, Buffer.from([...varint(20 * 8), 1])), budget);
    expect(compareBlocks([truth[ironwood]!], received).faults).toEqual([]);
    expect([...budget.unknown]).toEqual(["block.20"]);
  });

  it.each<[string, Buffer]>([
    [
      "thousands of fields nobody knows",
      Buffer.from(Array.from({ length: 5_000 }, (_, i) => [...varint((i + 20) * 8), 1]).flat()),
    ],
    [
      "a transaction of two million empty spends",
      Buffer.concat([
        Buffer.from([0x3a, ...varint(4_000_000)]),
        Buffer.alloc(4_000_000, "2200", "hex"),
      ]),
    ],
  ])("is unreadable when it is %s", (_, flood) => {
    const before = process.memoryUsage().heapUsed;
    expect(() => read(withMore(answer, flood))).toThrow(/too many/);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(100 * 1024 * 1024);
  });

  it("is cut when it is a hundred thousand faults", () => {
    const strange = Array.from({ length: 100_000 }, (_, i) => ({
      ...sent[0]!.txs[0]!,
      txid: `${i}`,
    }));
    const received = withBlock(0, (b) => ({ ...b, txs: [...b.txs, ...strange] }));
    expect(compareBlocks(truth, received).faults).toHaveLength(3_000);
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
    ["a field number no message can have", [...varint(2 ** 32), 1]],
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
