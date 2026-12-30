import { describe, expect, it } from "vitest";
import { createMempoolReader } from "../mempool-listing";
import {
  KIND_WAIT_SEC,
  MAX_ANNOUNCED_PER_READ,
  PENDING_WINDOW_SEC,
  PendingTracker,
  transactionEvent,
} from "../stream/pending";
import { StreamReader } from "../stream/reader";
import { SpanWatch } from "../stream/watch-span";
import { pendingRow, watchSpan } from "./support/stream-chain";

const T = 1_798_000_000;

function primed(): PendingTracker {
  const tracker = new PendingTracker();
  tracker.windowStart(T);
  tracker.accept([], T);
  return tracker;
}

describe("which pending transactions are announced", () => {
  it("marks what was there before the start, without announcing it", () => {
    const tracker = new PendingTracker();
    expect(tracker.accept([pendingRow(1)], T)).toEqual([]);
    expect(tracker.accept([pendingRow(1), pendingRow(2)], T + 1)).toEqual([pendingRow(2)]);
  });

  it("announces a row once, however often it is read", () => {
    const tracker = primed();
    expect(tracker.accept([pendingRow(1)], T + 1)).toHaveLength(1);
    for (let t = T + 2; t < T + 20; t += 1) {
      tracker.windowStart(t);
      expect(tracker.accept([pendingRow(1)], t)).toEqual([]);
    }
  });

  it("does not repeat old rows when the clock slips back a little", () => {
    const tracker = primed();
    const late = tracker.windowStart(T + 200);
    tracker.accept([], T + 200);
    expect(tracker.windowStart(T + 180)).toBe(late);
    expect(tracker.takeSetBack()).toBeNull();
  });

  it("starts over when the clock is set back, and says from when it may have missed some", () => {
    const tracker = primed();
    tracker.windowStart(T + 3_600);
    tracker.accept([], T + 3_600);
    expect(tracker.windowStart(T)).toBe(T - PENDING_WINDOW_SEC);
    expect(tracker.takeSetBack()).toBe(T - PENDING_WINDOW_SEC);
    expect(tracker.takeSetBack()).toBeNull();
    expect(tracker.accept([pendingRow(1)], T)).toEqual([]);
    tracker.windowStart(T + 1);
    expect(tracker.accept([pendingRow(1), pendingRow(2)], T + 1)).toEqual([pendingRow(2)]);
  });

  it("waits a few seconds for the kind, then says it is unknown", () => {
    const tracker = primed();
    const bare = pendingRow(1, { kind: null });
    expect(tracker.accept([bare], T + 1)).toEqual([]);
    expect(tracker.accept([pendingRow(1, { kind: "shielded" })], T + 2)[0]?.kind).toBe("shielded");

    expect(tracker.accept([pendingRow(2, { kind: null })], T + 2)).toEqual([]);
    expect(tracker.accept([], T + 1 + KIND_WAIT_SEC)).toEqual([]);
    const late = tracker.accept([], T + 2 + KIND_WAIT_SEC);
    expect(late.map((r) => r.txid)).toEqual([pendingRow(2).txid]);
    expect(transactionEvent(late[0]!)).toMatchObject({
      kind: null,
      unknowns: { kind: "unmeasured" },
    });
    expect(tracker.accept([pendingRow(2)], T + 30)).toEqual([]);
  });

  it("keeps every row of a poll that listed several in the same second, in one order", () => {
    const rows = [pendingRow(3), pendingRow(1), pendingRow(2)];
    const txids = (order: typeof rows) =>
      primed()
        .accept(order, T + 1)
        .map((r) => r.txid);
    expect(txids(rows)).toHaveLength(3);
    expect(txids(rows)).toEqual(txids([...rows].reverse()));
  });

  it("spreads a flood over several reads and loses none of it", () => {
    const tracker = primed();
    const flood = Array.from({ length: MAX_ANNOUNCED_PER_READ * 2 + 7 }, (_, i) => pendingRow(i));
    const sent = [tracker.accept(flood, T + 1)];
    expect(tracker.backlog).toBe(MAX_ANNOUNCED_PER_READ + 7);
    // The rows have left the window by the time the last are sent.
    for (let i = 2; i < 5; i += 1) sent.push(tracker.accept([], T + i * 100));
    expect(sent.map((s) => s.length)).toEqual([
      MAX_ANNOUNCED_PER_READ,
      MAX_ANNOUNCED_PER_READ,
      7,
      0,
    ]);
    expect(tracker.backlog).toBe(0);
    expect(new Set(sent.flat().map((r) => r.txid)).size).toBe(flood.length);
  });
});

describe("a transaction event", () => {
  it("states a figure exactly as the pending list does", async () => {
    for (const [feeZat, size] of [
      [3_000, 9_200],
      [2_000, 208],
      [0, 500],
      [1, 1_999_999],
    ] as const) {
      const txid = pendingRow(1).txid;
      const listed = await createMempoolReader({
        listing: async () => ({ [txid]: { fee: feeZat / 1e8, size, time: T } }) as never,
      }).snapshot();
      const { seenAt, sizeBytes, feeZat: fee, feeRateZatPerByte } = listed.entries[0]!;
      const row = pendingRow(1, { firstSeen: T, sizeBytes: size, feeZat });
      expect(transactionEvent(row)).toMatchObject({
        seenAt,
        sizeBytes,
        feeZat: fee,
        feeRateZatPerByte,
      });
    }
  });

  it("gives every null its reason, and never 0 for unknown", () => {
    const row = pendingRow(1, { firstSeen: null, sizeBytes: null, feeZat: null, kind: "coinbase" });
    const event = transactionEvent(row);
    expect(event.feeZat).toBeNull();
    expect(Object.keys(event.unknowns!).sort()).toEqual([
      "feeRateZatPerByte",
      "feeZat",
      "kind",
      "seenAt",
      "sizeBytes",
    ]);
    expect(transactionEvent(pendingRow(1)).unknowns).toBeUndefined();
  });
});

describe("whether the recorder's watch is unbroken", () => {
  const watching = () => {
    const watch = new SpanWatch();
    expect(watch.judge(watchSpan({ lastPollAt: T }), T)).toEqual({ live: true, gap: null });
    return watch;
  };

  it("is while one span goes on", () => {
    const watch = watching();
    expect(watch.judge(watchSpan({ lastPollAt: T + 3 }), T + 5).gap).toBeNull();
    expect(watch.lastPollAt).toBe(T + 3);
  });

  it("is not once the recorder has been silent for more than ten seconds", () => {
    const watch = watching();
    expect(watch.judge(watchSpan({ lastPollAt: T }), T + 10).gap).toBeNull();
    expect(watch.judge(watchSpan({ lastPollAt: T }), T + 11).gap).toEqual({ from: T, to: null });
    expect(watch.judge(watchSpan({ lastPollAt: T + 12 }), T + 12).gap).toEqual({
      from: T,
      to: T + 12,
    });
    expect(watch.judge(watchSpan({ lastPollAt: T + 15 }), T + 15).gap).toBeNull();
  });

  it("is broken by a new span, even one already polling when first read", () => {
    const next = watchSpan({ id: 8, startedAt: T + 20, lastPollAt: T + 23, polls: 2 });
    expect(watching().judge(next, T + 23)).toEqual({ live: true, gap: { from: T, to: T + 23 } });
  });

  it("is broken by a span started again under the same id", () => {
    const again = watchSpan({ startedAt: T + 4, lastPollAt: T + 4, polls: 1 });
    expect(watching().judge(again, T + 4).gap).toEqual({ from: T, to: T + 4 });
  });

  it("does not trust a span that has not completed a poll", () => {
    const watch = watching();
    const empty = watchSpan({ id: 8, startedAt: T + 20, lastPollAt: T + 20, polls: 0 });
    expect(watch.judge(empty, T + 20)).toEqual({ live: false, gap: { from: T, to: null } });
    const polled = { ...empty, lastPollAt: T + 26, polls: 1 };
    expect(watch.judge(polled, T + 26).gap).toEqual({ from: T, to: T + 26 });
  });

  it("is broken by a closed span, and unknown with no span at all", () => {
    expect(watching().judge(watchSpan({ closedAt: T }), T + 1).live).toBe(false);
    expect(new SpanWatch().judge(null, T)).toEqual({ live: false, gap: { from: T, to: null } });
  });
});

describe("a read of the pending rows", () => {
  const reading = (count: number) => {
    const rows = Array.from({ length: count }, (_, i) => pendingRow(i));
    const pool = { query: async () => ({ rows: [{ span: watchSpan(), rows }] }) };
    return new StreamReader(pool as unknown as ConstructorParameters<typeof StreamReader>[0]);
  };

  it("fails when it holds more rows than a mempool can, rather than leave some out", async () => {
    await expect(reading(20_001).pending(T)).rejects.toThrow("too many pending rows");
    expect((await reading(20_000).pending(T)).rows).toHaveLength(20_000);
  });
});
