import { describe, expect, it } from "vitest";
import { channelSet, EventLog } from "../stream/event-log";
import { CHANNELS, type MinedEvent, type SwapEvent } from "../stream/events";
import { Feed, SWAPS_READ_GAP_SEC, VENUE_SILENT_SEC } from "../stream/feed";
import { SSE } from "../stream/format";
import { MINED_GIVE_UP_SEC, type MinedEntry } from "../stream/mined";
import { MAX_SWAPS_PER_READ, SWAP_WINDOW_SEC, SWAP_WRITE_SLACK_SEC } from "../stream/swaps";
import type { V1TransactionListItem, V1Transfer } from "../v1/dto";
import { chain, watchSpan } from "./support/stream-chain";

const T = 1_798_000_000;

function world() {
  const log = new EventLog("run");
  const feed = new Feed(log, T);
  let from = 0;
  const blocks = (forks: string, now: number, first = 100) =>
    feed.onBlocks({ blocks: chain(first, forks), nodeTip: null }, now);
  const swaps = (now: number, rows: V1Transfer[] = [], heardAt = now) => {
    feed.swapBounds(now);
    feed.onSwaps({ swaps: rows, venues: [{ venue: "near-intents", lastSuccessAt: heardAt }] }, now);
  };
  const events = (channel: "mined" | "swaps") => {
    const text = log.after(from, channelSet(CHANNELS), 1e9, SSE)!.frames.join("");
    from = log.last;
    const types = channel === "mined" ? ["mined"] : ["swap"];
    return [...text.matchAll(/^event: (.+)\ndata: (.+)$/gm)]
      .map((m) => ({ type: m[1]!, data: JSON.parse(m[2]!) }))
      .filter(({ type, data }) => types.includes(type) || data.channel === channel);
  };
  blocks("aaa", T);
  feed.onPending({ span: watchSpan({ lastPollAt: T }), rows: [] }, T);
  return { log, feed, blocks, swaps, events };
}

const item = (txid: string, { block }: MinedEntry): V1TransactionListItem => ({
  txid,
  blockHeight: block.height,
  blockHash: block.hash,
  timestamp: block.timestamp,
  sizeBytes: 300,
  kind: "transparent",
  direction: null,
  pools: [],
  feeZat: 1_000,
});

describe("the mined channel", () => {
  it("tells each announced block's transactions once, in the order of the blocks", () => {
    const { feed, blocks, events } = world();
    expect(feed.nextMined).toBeNull();
    blocks("aaaaa", T + 1);
    for (let entry = feed.nextMined; entry; entry = feed.nextMined) {
      feed.onMined(entry, [item(`t${entry.block.height}`, entry)], T + 1);
    }
    const told = events("mined").map((e) => e.data as MinedEvent);
    expect(told.map((e) => [e.block.height, e.transactions![0]!.txid])).toEqual([
      [103, "t103"],
      [104, "t104"],
    ]);
    blocks("aaaaa", T + 2);
    expect(feed.nextMined).toBeNull();
  });

  it("drops a read whose block was undone meanwhile, though the block is back", () => {
    const { feed, blocks, events } = world();
    blocks("aaaa", T + 1);
    const entry = feed.nextMined!;
    blocks("aaa", T + 2);
    expect(feed.nextMined).toBeNull();
    blocks("aaaa", T + 3);
    feed.onMined(entry, [item("t", entry)], T + 3);
    expect(events("mined")).toEqual([]);
    feed.onMined(feed.nextMined!, [item("t", entry)], T + 3);
    expect(events("mined")).toHaveLength(1);
  });

  it("owes nothing from before a skip", () => {
    const { feed, blocks } = world();
    blocks("aaaa", T + 1);
    blocks("a".repeat(101), T + 2, 900);
    expect(feed.nextMined).toBeNull();
  });

  it("stops vouching while a block waits, and gives it up so that those behind it are told", () => {
    const { feed, blocks, events } = world();
    feed.onMinedDone(T);
    blocks("aaaa", T + 1);
    const vouched = (now: number) => {
      feed.onPending({ span: watchSpan({ lastPollAt: now }), rows: [] }, now);
      return feed.heartbeat(["mined"], now).channels.mined!.vouched;
    };
    expect(vouched(T + 2)).toBe(true);
    expect(vouched(T + 11)).toBe(false);
    const entry = feed.nextMined!;
    feed.onMinedFailed(entry, T + MINED_GIVE_UP_SEC);
    expect(feed.nextMined).toBe(entry);
    expect(feed.minedBehind(T + MINED_GIVE_UP_SEC)).toBe(MINED_GIVE_UP_SEC - 1);
    feed.onMinedFailed(entry, T + 1 + MINED_GIVE_UP_SEC);
    expect(feed.nextMined).toBeNull();
    expect(events("mined").at(-1)!.data).toMatchObject({
      block: { height: 103, hash: "103-a" },
      transactions: null,
      count: 4,
      reread: "/v1/blocks/103-a/transactions",
    });
  });
});

const swap = (id: string, over: Partial<V1Transfer> = {}, usd = 123.456789012345): V1Transfer => ({
  id,
  protocol: "near-intents",
  direction: "in",
  status: "completed",
  timestamp: T - 60,
  zecAmountZat: 5,
  legs: {
    zcash: { chain: "zcash", asset: "ZEC", amount: 1, usdAtSwap: usd, txHash: null, address: null },
    counterpart: {
      chain: "eth",
      asset: "USDC",
      amount: 1,
      usdAtSwap: null,
      txHash: null,
      address: null,
    },
  },
  counterpartIsSynthetic: false,
  venueRecordKey: null,
  ...over,
});

describe("the swaps channel", () => {
  const told = (w: ReturnType<typeof world>) =>
    w.events("swaps").map(({ data }) => [data.id, data.revised, data.zecAmountZat]);

  it("tells what completed after the start, and again only when a published figure changed", () => {
    const w = world();
    w.swaps(T, [swap("old"), swap("open", { status: "pending" })]);
    expect(told(w)).toEqual([]);
    w.swaps(T + 5, [swap("old"), swap("open"), swap("new"), swap("wait", { status: "pending" })]);
    expect(told(w)).toEqual([
      ["new", false, 5],
      ["open", false, 5],
    ]);
    w.swaps(T + 10, [swap("new"), swap("old", { zecAmountZat: 6 })]);
    expect(told(w)).toEqual([["old", true, 6]]);
    w.swaps(T + 15, [swap("new", { status: "refunded" })]);
    expect(told(w)).toEqual([["new", true, 5]]);
  });

  it("is not told of dollars that differ in their last digits, and is of a real change", () => {
    const w = world();
    w.swaps(T, [swap("s")]);
    w.swaps(T + 5, [swap("s", {}, 123.45678901234)]);
    expect(told(w)).toEqual([]);
    w.swaps(T + 10, [swap("s", {}, 123.4568)]);
    expect(told(w)).toEqual([["s", true, 5]]);
  });

  it("asks for rows written well before its last read, and never moves its window back", () => {
    const { feed, swaps } = world();
    expect(feed.swapBounds(T)).toEqual({ from: T - SWAP_WINDOW_SEC, writtenSince: 0 });
    swaps(T);
    const later = { from: T + 5 - SWAP_WINDOW_SEC, writtenSince: T - SWAP_WRITE_SLACK_SEC };
    expect(feed.swapBounds(T + 5)).toEqual(later);
    expect(feed.swapBounds(T - 900)).toEqual(later);
  });

  it("spreads a flood over several reads, oldest first, and does not vouch until it is told", () => {
    const w = world();
    w.swaps(T);
    const flood = Array.from({ length: MAX_SWAPS_PER_READ + 2 }, (_, i) =>
      swap(`s${i}`, { timestamp: T - 1_000 + i }),
    );
    w.swaps(T + 5, flood);
    expect(told(w)).toHaveLength(MAX_SWAPS_PER_READ);
    const vouched = (now: number) => w.feed.heartbeat(["swaps"], now).channels.swaps!.vouched;
    expect(vouched(T + 5)).toBe(false);
    // One of those waiting is corrected meanwhile: told once, as it is now.
    w.swaps(T + 10, [{ ...flood.at(-1)!, zecAmountZat: 9 }]);
    expect(told(w)).toEqual([
      [`s${MAX_SWAPS_PER_READ}`, false, 5],
      [`s${MAX_SWAPS_PER_READ + 1}`, false, 9],
    ]);
    expect(vouched(T + 10)).toBe(true);
  });

  it("says when a protocol, or our own reads, went silent, and when each is back", () => {
    const w = world();
    w.swaps(T);
    const silentAt = T + VENUE_SILENT_SEC;
    w.swaps(silentAt, [], T);
    const venue = { channel: "swaps", reason: "venue-silent", venue: "near-intents", from: T };
    const gaps = () => w.events("swaps").map((e) => e.data);
    // Our own read came late too: 10 minutes in one step.
    expect(gaps()).toMatchObject([{ reason: "read-failed" }, venue, { reason: "read-failed" }]);
    expect(w.feed.heartbeat(["swaps"], silentAt).channels.swaps!.gaps).toMatchObject([
      { reason: "venue-silent", venue: "near-intents" },
    ]);
    w.swaps(silentAt + 5);
    expect(gaps()).toMatchObject([{ ...venue, to: silentAt + 5 }]);
    w.feed.tick(silentAt + 5 + SWAPS_READ_GAP_SEC);
    expect(gaps()).toEqual([]);
    w.feed.tick(silentAt + 6 + SWAPS_READ_GAP_SEC);
    expect(gaps()).toMatchObject([{ reason: "read-failed", from: silentAt + 5, to: null }]);
  });

  it("leaves a client that keeps the newest of each id with exactly our table, in any order", () => {
    let state = 7;
    const pick = (below: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
      return (state >> 8) % below;
    };
    for (let round = 0; round < 300; round += 1) {
      const w = world();
      const table = new Map<string, { row: V1Transfer; writtenAt: number; visibleAt: number }>();
      const client = new Map<string, V1Transfer>();
      let now = T;
      const read = () => {
        const { from, writtenSince } = w.feed.swapBounds(now);
        const rows = [...table.values()].filter(
          (r) => r.visibleAt <= now && r.row.timestamp >= from && r.writtenAt >= writtenSince,
        );
        w.feed.onSwaps({ swaps: rows.map((r) => r.row), venues: [] }, now);
        for (const { type, data } of w.events("swaps")) {
          if (type !== "swap") continue;
          const { revised, ...row } = data as SwapEvent;
          expect(revised).toBe(client.has(row.id));
          client.set(row.id, row);
        }
      };
      read();
      for (let step = 0; step < 40; step += 1) {
        now += pick(400);
        const id = `s${pick(12)}`;
        const old = table.get(id);
        // A write is seen up to ten minutes after the moment it carries, and one at a time per row.
        if (pick(2) === 0 && (old === undefined || old.visibleAt <= now)) {
          const status = old?.row.status === "completed" || pick(3) > 0 ? "completed" : "pending";
          const timestamp = old?.row.timestamp ?? now - pick(7_200);
          const row = swap(id, { zecAmountZat: 1 + pick(3), status, timestamp });
          table.set(id, { row, writtenAt: now, visibleAt: now + pick(600) });
        } else read();
      }
      now += 600;
      read();
      const completed = [...table.values()].filter((r) => r.row.status === "completed");
      expect(client).toEqual(new Map(completed.map(({ row }) => [row.id, row])));
    }
  });
});
