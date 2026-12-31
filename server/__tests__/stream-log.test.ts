import { describe, expect, it } from "vitest";
import { channelSet, EventLog, KEEP_EVENTS, KEEP_SEC } from "../stream/event-log";
import { SSE } from "../stream/format";
import { chain } from "./support/stream-chain";

const T = 1_798_000_000;
const BOTH = channelSet(["mempool", "blocks"]);
const BLOCKS = channelSet(["blocks"]);
const held = chain(100, "aa");

/** Events numbered from 1, the two channels taking turns unless one is named. */
function logWith(events: number, only?: "blocks"): EventLog {
  const log = new EventLog("run");
  log.startFrom(held);
  for (let n = 1; n <= events; n += 1) {
    log.append(only ?? (n % 2 ? "blocks" : "mempool"), "test", { n }, held, T);
  }
  return log;
}
const text = (log: EventLog, position: number, set = BOTH) =>
  log.after(position, set, 1e9, SSE)?.frames.join("") || null;

describe("continuing from an id", () => {
  it("goes on after the event it names, live and replayed alike", () => {
    const log = logWith(4);
    expect(log.resume("run-bm-2", BOTH)).toEqual({ position: 2 });
    expect(text(log, 2)).toBe(
      'id: run-bm-3\nevent: test\ndata: {"n":3}\n\nid: run-bm-4\nevent: test\ndata: {"n":4}\n\n',
    );
    expect(log.resume(log.idAt(4, BOTH), BOTH)).toEqual({ position: 4 });
    expect(text(log, 4)).toBeNull();
  });

  it("works from a client cut before any event", () => {
    const log = logWith(0);
    const id = log.idAt(log.last, BOTH);
    log.append("blocks", "test", { n: 1 }, held, T);
    expect(log.resume(id, BOTH)).toEqual({ position: 0 });
    expect(text(log, 0)).toContain('{"n":1}');
  });

  it("sends only the channels asked for, and passes over the rest", () => {
    const log = logWith(4);
    expect(text(log, 0, BLOCKS)).toBe(
      'id: run-b-1\nevent: test\ndata: {"n":1}\n\nid: run-b-3\nevent: test\ndata: {"n":3}\n\n',
    );
    // One at the same place with other channels is told of its own.
    expect(text(log, 0)).toContain("id: run-bm-2\n");
    expect(log.after(3, BLOCKS, 1e9, SSE)).toEqual({ frames: [], position: 4, undoneFrom: null });
  });

  it("is refused for other channels, or the one added would look complete", () => {
    expect(logWith(4).resume("run-b-2", BOTH)).toEqual({ reset: "other-channels" });
  });

  it("is refused for another run, a later number, and anything that is not an id", () => {
    const log = logWith(4);
    for (const id of ["old-bm-2", "run-bm-5", "run-bm--1", "run-bm-", "x", "run-bm-2 "]) {
      expect(log.resume(id, BOTH), id).toEqual({ reset: "id-not-kept" });
    }
  });

  it("is refused once an event after it is no longer kept", () => {
    const log = logWith(KEEP_EVENTS + 3, "blocks");
    expect(log.size).toBe(KEEP_EVENTS);
    expect(log.resume("run-bm-2", BOTH)).toEqual({ reset: "id-not-kept" });
    expect(log.after(2, BOTH, 1e9, SSE)).toBeNull();
    expect(log.resume("run-bm-3", BOTH)).toEqual({ position: 3 });
    expect(text(log, 3)).toMatch(/^id: run-bm-4\n/);
  });

  it("goes on through a flood on the channel it did not ask for", () => {
    const log = new EventLog("run");
    log.startFrom(chain(100, "a"));
    log.append("blocks", "block", { n: 1 }, chain(100, "aa"), T);
    log.append("blocks", "block", { n: 2 }, chain(100, "aaa"), T);
    for (let n = 0; n <= KEEP_EVENTS; n += 1) log.append("mempool", "test", {}, held, T);
    expect(log.resume("run-b-1", BLOCKS)).toEqual({ position: 1 });
    expect(log.chainAt(1).at(-1)?.height).toBe(101);
    expect(log.chainAt(log.last).at(-1)?.height).toBe(102);
    expect(text(log, 1, BLOCKS)).toBe('id: run-b-2\nevent: block\ndata: {"n":2}\n\n');
    expect(log.after(1, BLOCKS, 1e9, SSE)!.position).toBe(log.last);
    expect(log.resume("run-bm-1", BOTH)).toEqual({ reset: "id-not-kept" });
  });

  it("forgets by age, but never makes a client that missed nothing start again", () => {
    const log = logWith(4);
    log.trim(T + KEEP_SEC);
    expect(log.size).toBe(4);
    log.trim(T + KEEP_SEC + 1);
    expect(log.size).toBe(0);
    expect(log.resume("run-bm-3", BOTH)).toEqual({ reset: "id-not-kept" });
    expect(log.resume("run-bm-4", BOTH)).toEqual({ position: 4 });
  });

  it("knows the chain as it was at each place", () => {
    const log = new EventLog("run");
    log.startFrom(chain(100, "a"));
    log.append("blocks", "block", {}, chain(100, "aa"), T);
    log.append("blocks", "block", {}, chain(100, "aaa"), T + 500);
    const tips = () => [0, 1, 2].map((n) => log.chainAt(n).at(-1)?.height);
    expect(tips()).toEqual([100, 101, 102]);
    log.trim(T + KEEP_SEC + 1);
    expect(log.chainAt(1).at(-1)?.height).toBe(101);
  });

  it("names the lowest height that a piece takes back, whichever event did", () => {
    const log = logWith(1);
    log.append("blocks", "reorg", {}, held, T, 101);
    log.append("blocks", "reorg", {}, held, T, 105);
    log.append("blocks", "block", {}, held, T);
    expect(log.after(0, BOTH, 1e9, SSE)!.undoneFrom).toBe(101);
    expect(log.after(2, BOTH, 1e9, SSE)!.undoneFrom).toBe(105);
    expect(log.after(3, BOTH, 1e9, SSE)!.undoneFrom).toBeNull();
  });

  it("hands over a bounded piece at a time", () => {
    const log = logWith(100);
    const piece = log.after(0, BOTH, 200, SSE)!;
    expect(piece.position).toBeLessThan(10);
    expect(log.after(piece.position, BOTH, 1e9, SSE)!.position).toBe(100);
  });
});
