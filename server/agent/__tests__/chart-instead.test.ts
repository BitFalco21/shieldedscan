import { describe, expect, it } from "vitest";
import type { CompletionParams, StreamEvent, Usage } from "../chat-client";
import { CHART_INSTEAD_NOTICE } from "../guard";
import { runAgentTurn, type AgentEvent } from "../loop";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/**
 * An answer that starts writing a series out row by row is stopped once and asked for as a chart:
 * told in the prompt, the model still listed ninety days of eight-decimal figures.
 */

const QUESTION = "how did the Orchard balance move each day since July?";
const LOOKUP = {
  id: "s1",
  name: "chain_status",
  arguments: JSON.stringify({ include: ["supply"] }),
};
const CHART = {
  id: "c1",
  name: "make_chart",
  arguments: JSON.stringify({
    series: [{ family: "pool", pool: "orchard", metric: "balance" }],
    from: "2026-07-01",
  }),
};
const BAD_CHART = { ...CHART, arguments: JSON.stringify({ series: [], range: "7d" }) };

const text = (t: string): StreamEvent => ({ type: "content", text: t });
const done = (toolCalls: (typeof LOOKUP)[] = [], promptTokens = 1_000): StreamEvent => ({
  type: "done",
  finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
  toolCalls,
  usage: { promptTokens, completionTokens: 50 },
});
const day = (n: number) => new Date(Date.UTC(2026, 6, 1 + n)).toISOString().slice(0, 10);
/** One event a row, as a stream arrives, so a stop is seen in how many were read. */
const listing = (rows: number): StreamEvent[] => [
  text("Day by day:\n\n| Day | ZEC |\n|---|---|\n"),
  ...Array.from({ length: rows }, (_, i) => text(`| ${day(i)} | 4,201.12345678 |\n`)),
  done(),
];

async function run(turns: StreamEvent[][], question = QUESTION, charts = true) {
  const params: CompletionParams[] = [];
  const signals: AbortSignal[] = [];
  const sent: number[] = [];
  const usages: Usage[] = [];
  const events: AgentEvent[] = [];
  for await (const e of runAgentTurn(
    {
      streamer: async function* (p, signal) {
        params.push(structuredClone(p));
        signals.push(signal);
        const round = sent.push(0) - 1;
        for (const event of turns.shift()!) {
          sent[round]!++;
          yield event;
        }
      },
      tools: new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS, undefined, { charts }),
      now: () => FIXTURE_NOW_MS,
      onUsage: (u) => usages.push(u),
    },
    [{ role: "user", content: question }],
    new AbortController().signal,
  )) {
    events.push(e);
  }
  // What the page is left showing: it clears its text at every `reset`.
  const answer = events.reduce(
    (shown, e) => (e.event === "reset" ? "" : e.event === "delta" ? shown + e.data.text : shown),
    "",
  );
  return { answer, events, params, signals, sent, usages };
}

const charted = (events: AgentEvent[]) => events.filter((e) => e.event === "chart").length;

describe("a series written out row by row", () => {
  it("is stopped at the eleventh row and answered with a chart", async () => {
    const r = await run([
      [done([LOOKUP])],
      listing(60),
      [done([CHART])],
      [text("Orchard fell after Ironwood opened."), done()],
    ]);
    expect(r.answer).toBe("Orchard fell after Ironwood opened.");
    expect(charted(r.events)).toBe(1);
    // The intro and eleven rows: the other forty-nine were never read.
    expect(r.sent[1]).toBe(12);
    const told = r.params[2]!;
    expect(told.messages.at(-1)).toMatchObject({ role: "tool" });
    expect(String(told.messages.at(-1)!.content).endsWith(CHART_INSTEAD_NOTICE)).toBe(true);
    // The same tools: fewer would lose the host's prompt cache, and the chart with it.
    expect(told.tools).toEqual(r.params[1]!.tools);
  });

  it("stops the call at the host, and still counts what it cost", async () => {
    const r = await run([
      [done([LOOKUP])],
      listing(60),
      [done([CHART])],
      [text("It fell."), done()],
    ]);
    expect(r.signals[1]!.aborted).toBe(true);
    expect(r.usages).toHaveLength(4);
    expect(r.usages[1]!.promptTokens).toBeGreaterThan(0);
    expect(r.usages[1]!.completionTokens).toBeGreaterThan(0);
  });

  it("is stopped once: a second listing is the answer", async () => {
    const r = await run([[done([LOOKUP])], listing(20), listing(20)]);
    expect(r.answer).toContain(day(19));
    expect(r.sent).toHaveLength(3);
  });

  it("still ends in an answer when the chart is refused", async () => {
    const r = await run([
      [done([LOOKUP])],
      listing(20),
      [done([BAD_CHART])],
      [text("It fell from July to September."), done()],
    ]);
    expect(r.answer).toBe("It fell from July to September.");
    expect(charted(r.events)).toBe(0);
  });

  it("clears rows that were taken for working", async () => {
    const r = await run([
      [done([LOOKUP])],
      [text("Let me check the days first.\n\n"), ...listing(20)],
      [done([CHART])],
      [text("It fell."), done()],
    ]);
    const kinds = r.events.map((e) => e.event);
    expect(kinds).toContain("working");
    expect(kinds.lastIndexOf("reset")).toBeGreaterThan(kinds.lastIndexOf("working"));
    expect(r.answer).toBe("It fell.");
  });

  it("is left alone once a chart was refused, for no other chart may exist", async () => {
    const r = await run([[done([BAD_CHART])], listing(20)]);
    expect(r.sent).toHaveLength(2);
    expect(r.answer).toContain(day(19));
  });

  it("is stopped only while the chart still fits in the turn", async () => {
    const outcomes = new Set<string>();
    // The lookup's bill walks up to the turn's allowance, across the point where a chart stops fitting,
    // in steps shorter than the stopped call's own cost.
    for (let spent = 0; spent <= 400_000; spent += 16_000) {
      const r = await run([
        [done([LOOKUP], spent)],
        listing(20),
        [done([CHART])],
        [text("It fell."), done()],
      ]);
      const told = r.params.filter((p) =>
        String(p.messages.at(-1)!.content).includes(CHART_INSTEAD_NOTICE),
      );
      for (const p of told) expect(p.tools.length, `${spent} spent`).toBeGreaterThan(0);
      outcomes.add(told.length > 0 ? "charted" : "listed");
    }
    expect([...outcomes]).toEqual(["charted", "listed"]);
  });

  it("is stopped under a chart too, and needs no second one", async () => {
    const r = await run([[done([CHART])], listing(20), [text("It fell."), done()]]);
    expect(r.answer).toBe("It fell.");
    expect(charted(r.events)).toBe(1);
  });

  it("is left alone under a chart of another period: the rows are then nowhere else", async () => {
    const months = Array.from({ length: 12 }, (_, i) =>
      text(`| 2025-${String(i + 1).padStart(2, "0")} | 4,201.12 |\n`),
    );
    const r = await run([[done([CHART])], [...months, done()]]);
    expect(r.sent).toHaveLength(2);
    expect(r.answer).toContain("2025-12");
  });

  it("is left alone when asked for, when short, or with charts off", async () => {
    const plain = [[done([LOOKUP])], listing(20)];
    const asked = await run(structuredClone(plain), "give me a table of Orchard's balance per day");
    const short = await run([[done([LOOKUP])], listing(10)]);
    const off = await run(structuredClone(plain), QUESTION, false);
    for (const r of [asked, short, off]) {
      expect(r.sent).toHaveLength(2);
      expect(r.answer).toContain(day(9));
    }
  });
});
