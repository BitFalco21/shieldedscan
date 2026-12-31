import { describe, expect, it } from "vitest";
import type { ShownTable, TableRequest } from "@/domain";
import type { StreamEvent } from "../chat-client";
import { runAgentTurn } from "../loop";
import { AgentTools } from "../tools";
import { tablesToShow } from "../tools/table-attach";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** The table a lookup held, shown whichever tool the model chose. Over the real routes. */

const tools = (tables = true) =>
  new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS, undefined, { tables });
const read = async (name: string, args: Record<string, unknown>, tables = true) =>
  tools(tables).dispatch(name, JSON.stringify(args));

describe("a lookup that read several rows", () => {
  it.each([
    ["chain_activity", { mode: "exchange-reserves", lastDays: 7 }, "exchanges"],
    ["chain_activity", { mode: "exchange-reserves", allTime: true }, "exchanges"],
    ["chain_activity", { mode: "mining-pools", lastDays: 30 }, "mining-pools"],
    ["chain_activity", { mode: "mining-pools", allTime: true }, "mining-pools"],
    [
      "chain_history",
      { mode: "largest", by: "shielding", from: "2026-07-01" },
      "largest-transactions",
    ],
  ])("%s %j holds its table", async (name, args, kind) => {
    const r = await read(name, args);
    expect(
      r.attachedTables?.map((t) => t.kind),
      r.content.slice(0, 300),
    ).toEqual([kind]);
    expect(r.content).toContain("The reader sees these rows as a table");
    // The same call with tables off is the same reply less that note, and no table.
    const off = await read(name, args, false);
    expect(off.attachedTables).toBeUndefined();
    expect(r.content.startsWith(off.content)).toBe(true);
    expect(off.content).not.toContain('source="table"');
  });

  it("covers the days the lookup read, and no others", async () => {
    const r = await read("chain_activity", {
      mode: "exchange-reserves",
      from: "2026-07-01",
      to: "2026-07-15",
    });
    const t = r.attachedTables![0]!;
    expect(t.request).toMatchObject({ from: "2026-07-01", to: "2026-07-15" });
    expect(t.kind === "exchanges" && t.closing.day).toBe("2026-07-14");
  });

  it.each([
    ["chain_activity", { mode: "exchange-reserves", exchange: "binance", lastDays: 7 }],
    ["chain_activity", { mode: "exchange-reserves", groupBy: "day", lastDays: 7 }],
    ["chain_activity", { mode: "exchange-reserves", groupBy: "month", from: "2026-06-01" }],
    ["chain_activity", { mode: "mining-pools", miningPool: "viabtc", lastDays: 30 }],
    ["chain_history", { mode: "largest", by: "shielding", from: "2026-07-01", limit: 1 }],
    ["chain_status", { include: ["chain"] }],
  ])("%s %j holds none", async (name, args) => {
    expect((await read(name, args)).attachedTables).toBeUndefined();
  });
});

const made = (request: Partial<TableRequest>): ShownTable =>
  ({ kind: request.table, request: { from: null, to: null, ...request } }) as ShownTable;

describe("which tables an answer shows", () => {
  const nov = made({ table: "exchanges", from: "2026-11-01", to: "2026-12-01" });
  const oct = made({ table: "exchanges", from: "2026-10-01", to: "2026-11-01" });
  const sinceNov = made({ table: "exchanges", from: "2026-11-01" });
  const inward = made({ table: "largest-transactions", by: "shielding" });
  const outward = made({ table: "largest-transactions", by: "unshielding" });

  it("shows two periods, or two measures, that were both read", () => {
    expect(tablesToShow([], [[oct, nov]])).toEqual([oct, nov]);
    expect(tablesToShow([], [[inward], [outward]])).toEqual([inward, outward]);
  });

  it("shows only the later of two tries at the same days", () => {
    expect(tablesToShow([], [[nov], [sinceNov]])).toEqual([sinceNov]);
    expect(tablesToShow([], [[nov], [], [nov]])).toEqual([nov]);
  });

  it("shows both of two windows read side by side, which the model was told are shown", () => {
    expect(tablesToShow([], [[nov, sinceNov]])).toEqual([nov, sinceNov]);
    expect(tablesToShow([], [[nov, nov]])).toEqual([nov]);
  });

  it("lets a table asked for stand for the reads of its subject", () => {
    expect(tablesToShow([oct], [[nov]])).toEqual([oct]);
    expect(tablesToShow([inward], [[outward]])).toEqual([inward, outward]);
  });

  it("never shows more than two", () => {
    expect(tablesToShow([], [[oct, nov, inward, outward]])).toHaveLength(2);
  });
});

it.each([
  ["a plain answer", "Answer."],
  [
    "an answer that opens with its working",
    `I have the data I need. Let me write the answer now.\n\n**ViaBTC** and **Foundry USA** found the most blocks over the last 30 days. Each share is a minimum, because some of the blocks no pool is named for may be its own.`,
  ],
])("reaches the reader through a turn that never called make_table: %s", async (_, text) => {
  const call: StreamEvent = {
    type: "done",
    finishReason: "tool_calls",
    toolCalls: [
      {
        id: "a",
        name: "chain_activity",
        arguments: JSON.stringify({ mode: "mining-pools", lastDays: 30 }),
      },
    ],
    usage: null,
  };
  const answer: StreamEvent[] = [
    { type: "content", text },
    { type: "done", finishReason: "stop", toolCalls: [], usage: null },
  ];
  const turns = [[call], answer];
  const shown: string[] = [];
  let narrated = false;
  for await (const e of runAgentTurn(
    {
      streamer: async function* () {
        yield* turns.shift()!;
      },
      tools: tools(),
      now: () => FIXTURE_NOW_MS,
    },
    [{ role: "user", content: "q" }],
    new AbortController().signal,
  )) {
    if (e.event === "table") shown.push(e.data.kind);
    if (e.event === "narration") narrated = true;
  }
  // The second case is worth nothing unless its working really was split off.
  expect(narrated).toBe(text !== "Answer.");
  expect(shown).toEqual(["mining-pools"]);
});
