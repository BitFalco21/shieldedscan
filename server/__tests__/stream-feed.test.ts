import { describe, expect, it } from "vitest";
import { channelSet, EventLog } from "../stream/event-log";
import { CHANNELS } from "../stream/events";
import {
  BEHIND_DOUBT_SEC,
  BEHIND_GAP_SEC,
  Feed,
  READ_GAP_SEC,
  type BlocksRead,
} from "../stream/feed";
import { SSE } from "../stream/format";
import { MAX_ANNOUNCED_PER_READ, type PendingRow } from "../stream/pending";
import { chain, pendingRow, watchSpan } from "./support/stream-chain";

const T = 1_798_000_000;

/** A feed whose events are read back as `[type, data]`. */
function world(start: { recorder?: boolean } = {}) {
  const log = new EventLog("run");
  const feed = new Feed(log, T);
  let from = 0;
  const blocks = (forks: string, now: number, nodeTip: BlocksRead["nodeTip"] = null) =>
    feed.onBlocks({ blocks: chain(100, forks), nodeTip }, now);
  const pending = (now: number, rows: PendingRow[] = [], span = watchSpan({ lastPollAt: now })) => {
    feed.pendingWindowStart(now);
    feed.onPending({ span, rows }, now);
  };
  const events = (): [string, Record<string, unknown>][] => {
    const text = log.after(from, channelSet(CHANNELS), 1e9, SSE)!.frames.join("");
    from = log.last;
    return [...text.matchAll(/^event: (.+)\ndata: (.+)$/gm)].map((m) => [m[1]!, JSON.parse(m[2]!)]);
  };
  blocks("aaa", T);
  if (start.recorder === false) feed.onPending({ span: null, rows: [] }, T);
  else pending(T);
  return { log, feed, blocks, pending, events };
}

describe("the blocks channel", () => {
  it("sends a reorg, then its replacement, with the fields the block list names", () => {
    const w = world();
    expect(w.events()).toEqual([]);
    w.blocks("aabb", T + 1);
    const [reorg, first, second] = w.events();
    expect(reorg).toEqual([
      "reorg",
      { fromHeight: 102, removed: [{ height: 102, hash: "102-a" }] },
    ]);
    expect(first).toEqual([
      "block",
      { height: 102, hash: "102-b", prevHash: "101-a", timestamp: T + 50, txCount: 3 },
    ]);
    expect(second![1].height).toBe(103);
  });

  it("greets a client that resumes between a reorg and its replacement with the chain at that place", () => {
    const w = world();
    w.blocks("aabb", T + 1);
    const tips = [0, 1, 2, 3].map((n) => w.feed.hello(["blocks"], n, true, T + 1).blocks![0]!.hash);
    expect(tips).toEqual(["102-a", "101-a", "102-b", "103-b"]);
  });

  it("resets after a jump, with the chain it now holds", () => {
    const w = world();
    w.feed.onBlocks({ blocks: chain(900, "aa"), nodeTip: null }, T + 1);
    expect(w.events()).toEqual([
      [
        "reset",
        {
          reason: "blocks-skipped",
          blocks: [
            { height: 901, hash: "901-a" },
            { height: 900, hash: "900-a" },
          ],
        },
      ],
    ]);
  });

  it("says when our node has blocks the index lacks, and only then", () => {
    const w = world();
    const tip = { height: 103, hash: "103-a", seenAt: T + 5 };
    for (let t = T + 5; t < T + 5 + BEHIND_GAP_SEC; t += 1) {
      w.pending(t);
      w.blocks("aaa", t, tip);
    }
    expect(w.events()).toEqual([]);
    const late = T + 5 + BEHIND_GAP_SEC;
    w.blocks("aaa", late, tip);
    expect(w.events()).toMatchObject([
      ["gap", { channel: "blocks", reason: "index-behind", from: T + 5, to: null }],
    ]);
    expect(w.feed.heartbeat(["blocks"], late).channels.blocks!.vouched).toBe(false);
    // The blocks come first: nothing was lost, only late.
    w.blocks("aaaa", late + 1, tip);
    expect(w.events()).toMatchObject([
      ["block", { height: 103 }],
      ["gap", { reason: "index-behind", from: T + 5, to: late + 1 }],
    ]);
  });

  /** Whether the blocks channel is vouched for on each second while our node is on `tip`. */
  const vouchedOn = (forks: string, tip: BlocksRead["nodeTip"], seconds: number[]) => {
    const w = world();
    return seconds.map((s) => {
      w.pending(T + s);
      w.blocks(forks, T + s, tip);
      return w.feed.heartbeat(["blocks"], T + s).channels.blocks!.vouched;
    });
  };

  it("stops vouching once the index has been behind for longer than usual, before any gap", () => {
    const tip = { height: 103, hash: "103-a", seenAt: T + 1 };
    const seconds = [1, BEHIND_DOUBT_SEC, BEHIND_DOUBT_SEC + 1];
    expect(vouchedOn("aaa", tip, seconds)).toEqual([true, true, false]);
  });

  it("stops vouching for a block our node has replaced by another at the same height", () => {
    const tip = { height: 102, hash: "102-b", seenAt: T + 1 };
    expect(vouchedOn("aaa", tip, [1, 11])).toEqual([true, false]);
    // Even one the node was on before our index took the block it had left.
    expect(vouchedOn("aaa", { ...tip, seenAt: T - 5 }, [1, 11])).toEqual([true, false]);
    // Seen after we took our newest block, a lower one is where our node is now.
    const lower = { height: 101, hash: "101-b", seenAt: T + 1 };
    expect(vouchedOn("aaa", lower, [1, 11])).toEqual([true, false]);
  });

  it("goes on vouching when it is the node's tip that was read earlier than our chain", () => {
    const held = { height: 101, hash: "101-a", seenAt: T + 1 };
    expect(vouchedOn("aaa", held, [1, 40])).toEqual([true, true]);
    // A reorg we already followed, whose undone block is still the last tip the recorder saw.
    const undone = { height: 102, hash: "102-a", seenAt: T };
    expect(vouchedOn("aabb", undone, [1, 40])).toEqual([true, true]);
  });

  it("counts from the moment a block is undone, not from when our node first showed it", () => {
    for (const after of ["aa", "aab"]) {
      const w = world();
      // Held for longer than the gap takes to open, then undone before the recorder looks again.
      const tip = { height: 102, hash: "102-a", seenAt: T - 1 };
      const undoneAt = T + BEHIND_GAP_SEC + 20;
      let vouched = true;
      const readEverySecond = (forks: string, first: number, last: number) => {
        for (let now = first; now <= last; now += 1) {
          w.pending(now);
          w.blocks(forks, now, tip);
          vouched = w.feed.heartbeat(["blocks"], now).channels.blocks!.vouched;
        }
      };
      const gaps = () => w.events().filter(([type]) => type === "gap");
      readEverySecond("aaa", T, undoneAt - 1);
      readEverySecond(after, undoneAt, undoneAt + BEHIND_DOUBT_SEC - 1);
      expect([vouched, gaps()]).toEqual([true, []]);
      // If it lasts, we really are behind: since the block was undone.
      readEverySecond(after, undoneAt + BEHIND_DOUBT_SEC, undoneAt + BEHIND_GAP_SEC);
      expect(vouched).toBe(false);
      expect(gaps()).toMatchObject([["gap", { reason: "index-behind", from: undoneAt }]]);
    }
  });

  it("does not let a stopped index look like a quiet chain when the recorder is silent too", () => {
    const w = world();
    const span = watchSpan({ lastPollAt: T });
    for (let t = T + 1; t <= T + BEHIND_GAP_SEC; t += 1) {
      w.blocks("aaa", t);
      w.pending(t, [], span);
      w.feed.tick(t);
      if (t === T + 11) {
        expect(w.feed.heartbeat(["blocks"], t).channels.blocks).toMatchObject({
          vouched: false,
          gaps: [],
        });
      }
    }
    expect(w.events()).toMatchObject([
      ["gap", { channel: "mempool", reason: "not-watching", from: T, to: null }],
      ["gap", { channel: "blocks", reason: "not-watching", from: T, to: null }],
    ]);
    const back = T + BEHIND_GAP_SEC + 1;
    w.pending(back);
    w.feed.tick(back);
    expect(w.events()).toMatchObject([
      ["gap", { channel: "mempool", to: back }],
      ["gap", { channel: "blocks", to: back }],
    ]);
  });
});

describe("a read that fails", () => {
  it("becomes a gap by the clock alone, and the next good read closes it", () => {
    const w = world();
    w.feed.tick(T + READ_GAP_SEC);
    expect(w.events()).toEqual([]);
    w.feed.tick(T + READ_GAP_SEC + 1);
    w.feed.tick(T + READ_GAP_SEC + 2);
    expect(w.events()).toMatchObject([
      ["gap", { channel: "blocks", reason: "read-failed", from: T, to: null }],
      ["gap", { channel: "mempool", reason: "read-failed", from: T, to: null }],
    ]);
    w.blocks("aaaa", T + 30);
    expect(w.events()).toMatchObject([
      ["block", { height: 103 }],
      ["gap", { channel: "blocks", reason: "read-failed", from: T, to: T + 30 }],
    ]);
  });

  it("is noticed even when the process itself was frozen and no timer ran", () => {
    const w = world();
    w.blocks("aaa", T + 500);
    expect(w.events()).toMatchObject([
      ["gap", { reason: "read-failed", from: T, to: null }],
      ["gap", { reason: "read-failed", from: T, to: T + 500 }],
    ]);
  });

  it("is what an index with no blocks is, never a chain that vanished", () => {
    const w = world();
    expect(() => w.feed.onBlocks({ blocks: [], nodeTip: null }, T + 1)).toThrow();
    expect(w.events()).toEqual([]);
    expect(w.feed.hello(["blocks"], 0, false, T + 1).blocks).toHaveLength(3);
  });
});

describe("the mempool channel", () => {
  it("sends the transactions read with the end of a gap before the end itself", () => {
    const w = world();
    for (const t of [T + 5, T + 11, T + 15]) w.pending(t, [], watchSpan({ lastPollAt: T }));
    w.pending(T + 20, [pendingRow(1)], watchSpan({ id: 8, startedAt: T + 20, lastPollAt: T + 20 }));
    expect(w.events()).toMatchObject([
      ["gap", { reason: "not-watching", from: T, to: null }],
      ["transaction", { txid: pendingRow(1).txid, kind: "mixed" }],
      ["gap", { reason: "not-watching", from: T, to: T + 20, reread: "/v1/mempool/transactions" }],
    ]);
  });

  it("is not vouched for while a flood keeps transactions waiting past one read", () => {
    const w = world();
    const flood = Array.from({ length: MAX_ANNOUNCED_PER_READ * 2 + 1 }, (_, i) => pendingRow(i));
    const vouched = [1, 2, 3].map((s) => {
      w.pending(T + s, flood);
      return w.feed.heartbeat(["mempool"], T + s).channels.mempool!.vouched;
    });
    expect(vouched).toEqual([true, false, true]);
  });

  it("reports a clock set back as a gap, and announces what comes after it", () => {
    const w = world();
    w.pending(T + 3_600);
    w.events();
    w.pending(T, [pendingRow(1)]);
    expect(w.events()).toEqual([
      [
        "gap",
        {
          channel: "mempool",
          reason: "not-watching",
          from: T - 120,
          to: T,
          reread: "/v1/mempool/transactions",
        },
      ],
    ]);
    w.pending(T + 1, [pendingRow(1), pendingRow(2)]);
    expect(w.events()).toMatchObject([["transaction", { txid: pendingRow(2).txid }]]);
  });

  it("sends one event for a gap that began and ended between two reads", () => {
    const w = world();
    w.pending(T + 2, [], watchSpan({ startedAt: T + 1, lastPollAt: T + 1, polls: 1 }));
    expect(w.events()).toMatchObject([["gap", { from: T, to: T + 1 }]]);
  });

  it("is not vouched for, and says so, when nobody was watching at the start", () => {
    const w = world({ recorder: false });
    const { mempool } = w.feed.hello(["mempool"], 0, false, T).channels;
    expect(mempool).toMatchObject({
      vouched: false,
      gaps: [{ reason: "not-watching", from: T }],
    });
    expect(mempool!.limits).toMatch(/never announced/);
  });
});

describe("before both channels have been read", () => {
  it("is not ready to greet anyone, and keeps no event without a chain beside it", () => {
    const log = new EventLog("run");
    const feed = new Feed(log, T);
    feed.onPending({ span: watchSpan(), rows: [] }, T);
    feed.onPending({ span: watchSpan({ lastPollAt: T + 1 }), rows: [pendingRow(1)] }, T + 1);
    expect(feed.isReady(["blocks"])).toBe(false);
    expect(log.last).toBe(0);
    feed.onBlocks({ blocks: chain(100, "aa"), nodeTip: null }, T + 2);
    expect(feed.isReady(["blocks"])).toBe(true);
    expect(feed.hello(["blocks"], log.last, false, T + 2).blocks).toHaveLength(2);
    // Another channel that has not been read holds back only those who ask for it.
    expect(feed.isReady(["blocks", "swaps"])).toBe(false);
    feed.onSwaps({ swaps: [], venues: [] }, T + 2);
    expect(feed.isReady(["blocks", "swaps"])).toBe(true);
  });
});
