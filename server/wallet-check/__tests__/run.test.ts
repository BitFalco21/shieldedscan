import { describe, expect, it } from "vitest";

import type { RpcBlock } from "@/data/chain/rpc-types";
import type { ServerAnswer } from "../check-server";
import type { Fault, FaultKind } from "../compare";
import type { Attempt } from "../judge";
import {
  MAX_BLOCKS,
  runOnce,
  SETTLED_DEPTH,
  type RunDeps,
  type RunRecord,
  type Unconfirmed,
} from "../run";
import { keptFaults } from "../store";

const hashOf = (height: number, fork = 0) => (height * 16 + fork).toString(16).padStart(64, "0");
const TIP = 2_000;
const fault = (height: number, kind: FaultKind = "tx-missing"): Fault => ({
  height,
  kind,
  txid: "a",
});
const answered = (faults: Fault[] = []): Attempt => ({
  kind: "answer",
  behind: false,
  comparison: { faults, blocks: 1, shieldedTxs: 0 },
});
const silence: Attempt = { kind: "no_answer", reason: "timeout" };

interface World {
  last?: number;
  unconfirmed?: Unconfirmed[];
  /** What each host answers, in turn; the last one repeats. */
  hosts: Record<string, Attempt[]>;
  /** Trees that do not match the blocks. */
  badTruth?: boolean;
  /** Our node changes chain while the servers are asked. */
  moves?: boolean;
}

function world({ last, unconfirmed = [], hosts, badTruth, moves }: World) {
  const saved: RunRecord[] = [];
  const settled: [string, string, FaultKind[]][] = [];
  const waits: number[] = [];
  const asked: Record<string, number[][]> = {};
  let clock = 1_000_000;
  let servers = 0;
  const deps: RunDeps = {
    node: {
      getTipHeight: () => Promise.resolve(TIP),
      getBlock: (height) =>
        Promise.resolve({
          height,
          hash: hashOf(height, moves === true && servers > 0 ? 1 : 0),
          previousblockhash: hashOf(height - 1, moves === true && servers > 0 ? 1 : 0),
          time: 1,
          tx: [],
          trees: badTruth === true ? { sapling: { size: height } } : {},
        } as unknown as RpcBlock),
    },
    store: {
      lastCheckedHeight: () => Promise.resolve(last ?? null),
      unconfirmed: () => Promise.resolve(unconfirmed),
      settle: (w, kinds) => Promise.resolve(void settled.push([w.runId, w.host, kinds])),
      save: (run) => Promise.resolve(void saved.push(run)),
    },
    servers: Object.keys(hosts).map((host) => ({ host, port: 443 })),
    check: ({ host }, truth) => {
      servers += 1;
      const turn = (asked[host] ??= []).push(truth.map((b) => b.height)) - 1;
      const attempt = hosts[host]![Math.min(turn, hosts[host]!.length - 1)]!;
      return Promise.resolve<ServerAnswer>({
        info: null,
        firstByteMs: 1,
        attempt,
        unknownFields: [],
      });
    },
    now: () => clock,
    sleep: (ms) => {
      waits.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    log: () => {},
  };
  return { deps, saved, settled, waits, asked };
}

const good = { a: [answered()], b: [answered()], c: [answered()] };

describe("one run", () => {
  it("covers every block once: from the last one checked to a settled depth", async () => {
    const w = world({ last: 1_900, hosts: good });
    expect(await runOnce(w.deps)).toMatchObject({
      from: 1_901,
      to: TIP - SETTLED_DEPTH,
      void: null,
    });
    expect(w.asked.a).toHaveLength(1);
    expect(w.asked.a![0]).toHaveLength(TIP - SETTLED_DEPTH - 1_900);
    expect(w.waits).toEqual([]);
  });

  it("takes the newest blocks after a long pause, and none when there is none", async () => {
    const run = await runOnce(world({ last: 5, hosts: good }).deps);
    expect(run!.to - run!.from + 1).toBe(MAX_BLOCKS);
    expect(await runOnce(world({ last: TIP - SETTLED_DEPTH, hosts: good }).deps)).toBeNull();
  });

  it("asks a server with a fault three more times, and the others once", async () => {
    const w = world({ last: 1_900, hosts: { ...good, bad: [answered([fault(1_950)])] } });
    const run = await runOnce(w.deps);
    expect(w.asked.bad).toHaveLength(4);
    expect(w.asked.a).toHaveLength(1);
    expect(w.waits).toEqual([5_000, 60_000, 300_000]);
    const bad = run!.results.find((r) => r.host === "bad")!;
    expect(bad).toMatchObject({ tries: 4, verdict: { state: "warning", faults: [fault(1_950)] } });
  });

  it("stops asking once the answer is clean", async () => {
    const w = world({ last: 1_900, hosts: { ...good, shaky: [silence, answered()] } });
    const run = await runOnce(w.deps);
    expect(w.asked.shaky).toHaveLength(2);
    expect(run!.results.at(-1)!.verdict.state).toBe("complete");
  });

  it.each<[string, Partial<World>, RunRecord["void"]]>([
    ["our notes do not add up", { badTruth: true }, "our_side"],
    ["our node changed chain meanwhile", { moves: true }, "our_chain_moved"],
    [
      "most servers fail the same block",
      { hosts: { a: [answered([fault(1_950)])], b: [answered([fault(1_950)])], c: [answered()] } },
      "servers_agree_against_us",
    ],
  ])("judges nobody when %s", async (_, over, reason) => {
    const w = world({ last: 1_900, hosts: good, ...over });
    expect(await runOnce(w.deps)).toMatchObject({ void: reason, results: [] });
    expect(w.saved).toHaveLength(1);
  });
});

describe("a warning of an earlier run", () => {
  const earlier = (...faults: Fault[]): Unconfirmed[] => [{ runId: "7", host: "a", faults }];

  it("is confirmed kind by kind, for that server alone", async () => {
    const hosts = { ...good, a: [answered([fault(10)]), answered(), answered()] };
    const w = world({
      last: 1_900,
      hosts,
      unconfirmed: earlier(fault(10), fault(11, "order")),
    });
    await runOnce(w.deps);
    // The block that holds the other kind came back right.
    expect(w.asked.a!.slice(0, 2)).toEqual([[10], [11]]);
    expect(w.settled).toEqual([["7", "a", ["tx-missing"]]]);
  });

  it("stays open while the server is silent", async () => {
    const hosts = { ...good, a: [answered([fault(10)]), silence, answered()] };
    const w = world({ last: 1_900, hosts, unconfirmed: earlier(fault(10), fault(11)) });
    await runOnce(w.deps);
    expect(w.settled).toEqual([]);
  });

  it("asks for a block of every kind, however many there are of one", async () => {
    const many = Array.from({ length: 30 }, (_, i) => fault(i + 101));
    const w = world({
      last: 1_900,
      hosts: good,
      unconfirmed: earlier(...many, fault(999, "order")),
    });
    await runOnce(w.deps);
    expect(w.asked.a!.slice(0, 5).flat()).toContain(999);
    expect(w.settled).toEqual([["7", "a", []]]);
  });
});

it("keeps some faults of every kind when there are too many to keep", () => {
  const many = Array.from({ length: 300 }, (_, i) => fault(i, "no-tree-size"));
  const kept = keptFaults([...many, fault(500, "order")]);
  expect(kept).toHaveLength(50);
  expect(kept.at(-1)!.kind).toBe("order");
});
