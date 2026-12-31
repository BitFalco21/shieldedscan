import { describe, expect, it } from "vitest";
import type { StreamEvent } from "../chat-client";
import { runAgentTurn, type AgentEvent } from "../loop";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** Tables through a whole turn with a scripted model: only a `make_table` result shows one. */

const done = (calls: Record<string, unknown>[] = []): StreamEvent => ({
  type: "done",
  finishReason: calls.length > 0 ? "tool_calls" : "stop",
  toolCalls: calls.map((args, i) => ({
    id: `t${i}`,
    name: "make_table",
    arguments: JSON.stringify(args),
  })),
  usage: null,
});

async function run(calls: Record<string, unknown>[], tables = true) {
  const turns: StreamEvent[][] = [[done(calls)], [{ type: "content", text: "Answer." }, done()]];
  let last = "";
  const tools = new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS, undefined, { tables });
  const events: AgentEvent[] = [];
  for await (const e of runAgentTurn(
    {
      streamer: async function* (p) {
        last = JSON.stringify(p.messages);
        yield* turns.shift()!;
      },
      tools,
      now: () => FIXTURE_NOW_MS,
    },
    [{ role: "user", content: "q" }],
    new AbortController().signal,
  )) {
    events.push(e);
  }
  return { events, last, shown: events.filter((e) => e.event === "table") };
}

const POOLS = { table: "mining-pools", range: "all" };

describe("a table in a turn", () => {
  it("comes after the answer and before the sources", async () => {
    const { events, shown } = await run([POOLS]);
    expect(shown).toHaveLength(1);
    const order = events.map((e) => e.event);
    expect(order.indexOf("table")).toBeGreaterThan(order.lastIndexOf("delta"));
    expect(order.indexOf("table")).toBeLessThan(order.indexOf("sources"));
  });

  it("is shown once however it was spelled, and at most two are shown", async () => {
    expect((await run([POOLS, { ...POOLS, sort: "blocks" }])).shown).toHaveLength(1);
    // The same days, named and written out.
    const named = { table: "largest-transactions", by: "shielding" };
    const day = (n: number) => new Date(FIXTURE_NOW_MS - n * 86_400_000).toISOString().slice(0, 10);
    const both = await run([
      { ...named, range: "7d" },
      { ...named, from: day(6) },
    ]);
    expect(both.shown).toHaveLength(1);
    const { shown, last } = await run([
      POOLS,
      { table: "exchanges" },
      { table: "exchanges", sort: "change" },
    ]);
    expect(shown).toHaveLength(2);
    expect(last).toContain("table-limit");
  });

  it("is not shown when refused, nor when the tool is off", async () => {
    expect((await run([{ table: "mining-pools", range: "2y" }])).shown).toEqual([]);
    const off = await run([POOLS], false);
    expect(off.shown).toEqual([]);
    expect(off.last).toContain("unknown tool: make_table");
    expect(off.last).not.toContain("## Tables");
  });
});
