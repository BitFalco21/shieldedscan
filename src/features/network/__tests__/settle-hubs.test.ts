import { afterEach, describe, expect, it, vi } from "vitest";
import { fixtureDataSource } from "@/data/fixture-source";
import { HUB_RADIUS, hash01, hubGraph, settleHubs, type HubGraph } from "../topology/settle-hubs";
import { settleInBackground } from "../topology/settle-in-background";

const graph = hubGraph(await fixtureDataSource.getNetworkTopology("all"));

/** The same forces written out plainly, one at a time, on objects. */
function plainly({ ids, links }: HubGraph): number[] {
  const hubs = ids.map((id, i) => {
    const r = 60 + 4 * i;
    const at = [Math.cos(2.4 * i) * r, Math.sin(2.4 * i) * r, (hash01(id, 7) * 2 - 1) * r * 0.7];
    return { at, v: [0, 0, 0] };
  });
  type Hub = (typeof hubs)[number];
  const pull = (a: Hub, b: Hub, force: (distance: number) => number) => {
    const by = b.at.map((x, k) => x - a.at[k]!);
    const distance = Math.hypot(...by) || 0.1;
    by.forEach((d, k) => {
      a.v[k]! += (d / distance) * force(distance);
      b.v[k]! -= (d / distance) * force(distance);
    });
  };
  for (let it = 0; it < 700; it += 1) {
    const step = 0.9 * (1 - it / 700) ** 2 + 0.02;
    hubs.forEach((a, i) =>
      hubs.slice(i + 1).forEach((b) => {
        pull(a, b, (d) => -(120 * 120 * 1.4) / (d * d));
        pull(a, b, (d) => (d < 40 ? -(40 - d) * 0.5 : 0));
      }),
    );
    for (let k = 0; k < links.length; k += 2) {
      pull(hubs[links[k]!]!, hubs[links[k + 1]!]!, (d) => (d - 120) * 0.0025 * d);
    }
    for (const hub of hubs) {
      hub.at.forEach((x, k) => {
        hub.v[k]! -= x * 0.004;
        hub.at[k]! += Math.max(-25, Math.min(25, hub.v[k]! * step));
        hub.v[k]! *= 0.35;
      });
    }
  }
  const outermost = Math.max(...hubs.map((hub) => Math.hypot(...hub.at)));
  return hubs.flatMap((hub) => hub.at.map((x) => (x / outermost) * HUB_RADIUS));
}

describe("settleHubs", () => {
  it("applies the push, the pull per link and the damping it is meant to", () => {
    // Few enough hubs that rounding cannot grow into a different picture.
    const small: HubGraph = {
      ids: ["a1", "b2", "c3", "d4", "e5"],
      links: Int32Array.from([0, 1, 1, 0, 1, 2, 3, 0, 0, 3, 0, 3]),
    };
    const settled = settleHubs(small);
    plainly(small).forEach((value, k) => expect(settled[k]).toBeCloseTo(value, 6));
  });

  it("gives the same picture every time", () => {
    expect(settleHubs(graph)).toEqual(settleHubs(graph));
  });

  it("ignores a link to itself and one past the hubs it carries", () => {
    const hub = { id: "a1" } as never;
    const kept = hubGraph({
      hubs: [hub, hub],
      hubEdges: [
        [0, 0],
        [0, 1],
        [1, 7],
      ],
    } as never);
    expect([...kept.links]).toEqual([0, 1]);
  });
});

describe("settleInBackground", () => {
  afterEach(() => vi.unstubAllGlobals());

  class FakeWorker {
    static last: FakeWorker;
    onmessage: ((event: { data: Float64Array }) => void) | null = null;
    onerror: ((event: { preventDefault(): void }) => void) | null = null;
    sent: HubGraph | null = null;
    ended = false;
    constructor() {
      FakeWorker.last = this;
    }
    postMessage(message: HubGraph) {
      this.sent = message;
    }
    terminate() {
      this.ended = true;
    }
  }

  it("takes the worker's answer and ends the worker", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const answer = settleInBackground(graph, new AbortController().signal);
    expect(FakeWorker.last.sent).toBe(graph);
    const settled = new Float64Array([1, 2, 3]);
    FakeWorker.last.onmessage!({ data: settled });
    expect(await answer).toBe(settled);
    expect(FakeWorker.last.ended).toBe(true);
  });

  it("draws the same picture when a worker cannot be made", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("refused");
        }
      },
    );
    expect(await settleInBackground(graph, new AbortController().signal)).toEqual(
      settleHubs(graph),
    );
  });

  it("draws the same picture when the worker's script fails to load", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const answer = settleInBackground(graph, new AbortController().signal);
    FakeWorker.last.onerror!({ preventDefault: () => {} });
    expect(await answer).toEqual(settleHubs(graph));
    expect(FakeWorker.last.ended).toBe(true);
  });

  it("ends the worker when the page is left", () => {
    vi.stubGlobal("Worker", FakeWorker);
    const controller = new AbortController();
    void settleInBackground(graph, controller.signal);
    controller.abort();
    expect(FakeWorker.last.ended).toBe(true);
  });
});
