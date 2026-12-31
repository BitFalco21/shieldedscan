import { describe, expect, it, vi } from "vitest";
import { Clients } from "../stream/clients";
import type { Connection } from "../stream/connection";
import { channelSet, EventLog } from "../stream/event-log";
import { WEBSOCKET } from "../stream/format";
import { Movements } from "../stream/movements";
import { chain } from "./support/stream-chain";

/** Clients share the event loop: one owed a hundred messages must not hold up those owed one. */

const T = 1_798_000_000;
const BLOCKS = 101;
const ADDRESS = "mine";

function world(cost: () => void = () => undefined) {
  const log = new EventLog("run");
  const movements = new Movements();
  const blocks = chain(100, "a".repeat(BLOCKS));
  log.startFrom(blocks);
  for (const block of blocks) {
    movements.put(block.hash, { movements: [], unresolvedInputs: 0 }, blocks);
  }
  const turns: (() => void)[] = [];
  const clients = new Clients(log, movements, null, (run) => turns.push(run));
  /** In the order they were written, whoever they are for. */
  const written: { to: number; event: string; height?: number; id?: string }[] = [];
  let made = 0;
  const join = () => {
    const to = (made += 1);
    let closed: () => void = () => undefined;
    const connection: Connection = {
      format: WEBSOCKET,
      ended: false,
      write: (frames) => {
        cost();
        for (const frame of frames) {
          const { event, id, data } = JSON.parse(String(frame));
          written.push({ to, event, id, height: data.block?.height ?? data.height });
        }
        return true;
      },
      onDrain: () => undefined,
      onClose: (listener) => (closed = listener),
      beat: () => undefined,
      end: () => closed(),
      destroy: () => closed(),
    };
    const set = channelSet(["blocks"]);
    const client = clients.add(connection, `203.0.113.${to}`, set, log.last, false, T);
    const watch = (after: { height: number; hash: string } | null) => {
      client.watcher.ask({ names: new Map([[ADDRESS, ADDRESS]]), after, ref: null });
      clients.send(client);
    };
    return { to, client, watch };
  };
  const from = { height: 100, hash: blocks[0]!.hash };
  const add = (hash: string) => {
    const height = blocks[0]!.height + blocks.length;
    const block = { ...blocks.at(-1)!, height, hash, prevHash: blocks.at(-1)!.hash };
    const next = [...blocks, block].slice(-BLOCKS);
    log.append("blocks", "block", { height, hash }, next, T);
    movements.put(hash, { movements: [], unresolvedInputs: 0 }, next);
  };
  const runAll = () => {
    for (let run = turns.shift(); run; run = turns.shift()) run();
  };
  return { log, clients, written, turns, join, from, add, runAll };
}

describe("fairness", () => {
  it("gives one that asks for a hundred blocks a few at a time, in order, and the others between", () => {
    const w = world();
    const slow = w.join();
    const quick = w.join();
    slow.watch(w.from);
    expect(w.written.length).toBeLessThan(10);
    expect(w.turns).toHaveLength(1);
    w.add("new");
    w.clients.sendAll();
    w.runAll();
    const place = w.written.findIndex((m) => m.to === quick.to && m.event === "block");
    expect(place).toBeLessThan(20);
    const heights = w.written
      .filter((m) => m.to === slow.to && m.event === "addresses")
      .map((m) => m.height);
    expect(heights).toEqual(Array.from({ length: BLOCKS }, (_, i) => 101 + i));
  });

  it("sends a heartbeat only after every block it says was told", () => {
    const w = world();
    const one = w.join();
    one.watch(w.from);
    w.add("new");
    w.clients.heartbeat(() => ({ channels: {}, asOf: T }));
    w.runAll();
    const beats = w.written.filter((m) => m.event === "heartbeat");
    expect(beats).toEqual([
      expect.objectContaining({ id: w.log.idAt(w.log.last, one.client.set) }),
    ]);
    expect(w.written.at(-1)!.event).toBe("heartbeat");
  });

  it("ends its turn after 10 ms and leaves the rest for the next", () => {
    let clock = 0;
    const spy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const w = world(() => (clock += 1));
      for (let i = 0; i < 100; i += 1) w.join();
      w.add("new");
      w.clients.sendAll();
      expect(w.written).toHaveLength(10);
      w.runAll();
      expect(new Set(w.written.map((m) => m.to)).size).toBe(100);
      expect(w.written).toHaveLength(100);
    } finally {
      spy.mockRestore();
    }
  });

  it("forgets one that left while it waited for its turn", () => {
    const w = world();
    const gone = w.join();
    gone.watch(w.from);
    const count = w.written.length;
    gone.client.connection.destroy();
    w.runAll();
    expect(w.written).toHaveLength(count);
  });
});
