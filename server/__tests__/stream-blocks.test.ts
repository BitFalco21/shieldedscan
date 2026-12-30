import { describe, expect, it } from "vitest";
import { blockChanges, chainOf } from "../stream/blocks";
import { chain } from "./support/stream-chain";

const heights = (blocks: { height: number }[]) => blocks.map((b) => b.height);

describe("what changed between two reads of the chain", () => {
  it("is nothing when nothing did", () => {
    expect(blockChanges(chain(100, "aaa"), chain(100, "aaa"))).toEqual({
      reorg: null,
      added: [],
      skipped: false,
    });
  });

  it("is the next block, or several at once, oldest first", () => {
    expect(heights(blockChanges(chain(100, "aaa"), chain(101, "aaa")).added)).toEqual([103]);
    expect(heights(blockChanges(chain(100, "aaa"), chain(102, "aaaa")).added)).toEqual([
      103, 104, 105,
    ]);
  });

  it("is a reorg and then the blocks that replaced it, one deep or many", () => {
    const one = blockChanges(chain(100, "aaa"), chain(100, "aabb"));
    expect(one.reorg).toEqual({ fromHeight: 102, removed: [{ height: 102, hash: "102-a" }] });
    expect(one.added.map((b) => b.hash)).toEqual(["102-b", "103-b"]);

    const deep = blockChanges(chain(100, "aaaaa"), chain(100, "abbbb"));
    expect(deep.reorg?.fromHeight).toBe(101);
    expect(heights(deep.reorg!.removed)).toEqual([104, 103, 102, 101]);
    expect(heights(deep.added)).toEqual([101, 102, 103, 104]);
  });

  it("announces a rollback before its replacement is there", () => {
    const rolledBack = blockChanges(chain(100, "aaa"), chain(99, "aaa"));
    expect(rolledBack.reorg?.removed).toEqual([{ height: 102, hash: "102-a" }]);
    expect(rolledBack.added).toEqual([]);
    const replaced = blockChanges(chain(99, "aaa"), chain(100, "aabb"));
    expect(replaced.reorg).toBeNull();
    expect(replaced.added.map((b) => b.hash)).toEqual(["102-b", "103-b"]);
  });

  it("announces a chain that leaves and comes back, both times", () => {
    const away = blockChanges(chain(100, "aa"), chain(100, "ab"));
    const back = blockChanges(chain(100, "ab"), chain(100, "aa"));
    expect(away.reorg?.removed[0]?.hash).toBe("101-a");
    expect(back.reorg?.removed[0]?.hash).toBe("101-b");
    expect(back.added.map((b) => b.hash)).toEqual(["101-a"]);
  });

  it("admits a jump past what one read covers, and never calls it a reorg", () => {
    expect(blockChanges(chain(100, "aaa"), chain(200, "aaa"))).toEqual({
      reorg: null,
      added: [],
      skipped: true,
    });
    // The same heights with nothing in common: deeper than we can follow.
    expect(blockChanges(chain(100, "aaa"), chain(100, "bbb")).skipped).toBe(true);
    // Exactly one window later, which still links.
    const next = blockChanges(chain(100, "aaa"), chain(103, "aaa"));
    expect(heights(next.added)).toEqual([103, 104, 105]);
  });
});

describe("a read of the chain", () => {
  it("comes out oldest first whatever order it arrived in", () => {
    expect(heights(chainOf(chain(100, "aaa").reverse()))).toEqual([100, 101, 102]);
  });

  it("is refused when it is empty or does not link, instead of announcing blocks as gone", () => {
    expect(() => chainOf([])).toThrow(/no blocks/);
    const [a, , c] = chain(100, "aaa");
    expect(() => chainOf([a!, c!])).toThrow(/do not link at height 102/);
    expect(() => chainOf([a!, { ...chain(101, "b")[0]!, prevHash: "other" }])).toThrow(/link/);
  });
});
