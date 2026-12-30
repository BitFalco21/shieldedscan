import { describe, expect, it } from "vitest";
import { AGENT_MODELS } from "@/domain";
import type { CompletionParams, StreamEvent } from "../chat-client";
import { effortPlan, MAX_OUTPUT_TOKENS, type EffortPlan } from "../effort";
import { MAX_ANSWER_CHARS, runAgentTurn, type AgentEvent } from "../loop";
import type { AgentTools } from "../tools";

/**
 * What each effort may spend, and what the loop does with it: when `auto` thinks harder, what
 * happens to a reply that went on thinking alone, and how long an answer may be.
 */

const tools = {
  charts: true,
  exports: true,
  defs: () => [{ type: "function", function: { name: "chain_status" } }],
  dispatch: async () => ({ content: "a figure", endpoints: [] }),
} as unknown as AgentTools;

const done = (over: Partial<Extract<StreamEvent, { type: "done" }>> = {}): StreamEvent => ({
  type: "done",
  finishReason: "stop",
  toolCalls: [],
  usage: { promptTokens: 1_000, completionTokens: 50 },
  ...over,
});
const text = (words: string): StreamEvent[] => [{ type: "content", text: words }, done()];
const lookups = (n: number): StreamEvent[] => [
  done({
    finishReason: "tool_calls",
    toolCalls: Array.from({ length: n }, (_, i) => ({
      id: `c${i}`,
      name: "chain_status",
      arguments: JSON.stringify({ i }),
    })),
  }),
];
const thoughtTooLong: StreamEvent[] = [
  { type: "reasoning", chars: 40 },
  done({ finishReason: "length" }),
];

async function run(plan: EffortPlan, turns: StreamEvent[][]) {
  const params: CompletionParams[] = [];
  const events: AgentEvent[] = [];
  const streamer = async function* (p: CompletionParams): AsyncGenerator<StreamEvent> {
    params.push(p);
    const turn = turns.shift();
    if (turn === undefined) throw new Error("script exhausted");
    yield* turn;
  };
  for await (const e of runAgentTurn(
    { streamer, tools, plan },
    [{ role: "user", content: "a question" }],
    new AbortController().signal,
  )) {
    events.push(e);
  }
  const answer = events.flatMap((e) => (e.event === "delta" ? [e.data.text] : [])).join("");
  return { params, events, answer, efforts: params.map((p) => p.effort) };
}

describe("effortPlan", () => {
  it("never asks GLM or Kimi to stop thinking, which they cannot", () => {
    for (const id of ["glm", "kimi"] as const) {
      const model = AGENT_MODELS.find((m) => m.id === id)!;
      for (const effort of model.efforts) {
        const { start, deeper, floor } = effortPlan(id, effort);
        expect([start, deeper, floor], `${id} ${effort}`).not.toContain("none");
      }
    }
  });

  it("asks for exactly the effort the reader chose, on every call", () => {
    for (const model of AGENT_MODELS) {
      for (const effort of model.efforts.filter((e) => e !== "auto")) {
        expect(effortPlan(model.id, effort)).toMatchObject({ start: effort, deeper: effort });
      }
    }
  });

  it("leaves room for a first round, its results and an answer at every effort", () => {
    // The loop withdraws the tools once a round, an answer and its retry no longer fit. Room for
    // three full rounds at the usual ~31,000-token prompt, growing by 10,000 a round.
    for (const model of AGENT_MODELS) {
      for (const effort of model.efforts) {
        const { replyTokens, turnTokens } = effortPlan(model.id, effort);
        const spent = 31_000 + 41_000;
        const next = 51_000 + replyTokens;
        expect(spent + 3 * next, `${model.id} ${effort}`).toBeLessThan(turnTokens + 41_000);
      }
    }
  });
});

describe("auto", () => {
  const auto = effortPlan("deepseek", "auto");

  it("does not think about a question one or two lookups answer", async () => {
    expect((await run(auto, [text("hello")])).efforts).toEqual(["none"]);
    expect((await run(auto, [lookups(2), text("two figures")])).efforts).toEqual(["none", "none"]);
  });

  it("thinks once a question needs several lookups, or a second round of them", async () => {
    expect((await run(auto, [lookups(3), text("three")])).efforts).toEqual(["none", "high"]);
    const twoRounds = await run(auto, [lookups(1), lookups(1), text("found it")]);
    expect(twoRounds.efforts).toEqual(["none", "none", "high"]);
  });

  it("gives every call the turn's own reply limit", async () => {
    const { params } = await run(auto, [lookups(3), text("three")]);
    expect(params.map((p) => p.maxTokens)).toEqual([auto.replyTokens, auto.replyTokens]);
  });
});

describe("a reply lost to thinking", () => {
  it("is asked again with the least thinking and its lookups still offered", async () => {
    const plan = effortPlan("kimi", "max");
    const { params, answer, efforts } = await run(plan, [
      thoughtTooLong,
      lookups(3),
      text("the answer"),
    ]);
    // Low to the end: the lookups that follow must not raise it again.
    expect(efforts).toEqual(["max", "low", "low"]);
    expect(params[1]!.tools).toHaveLength(1);
    expect(answer).toBe("the answer");
  });

  it("happens once: a second one closes in our own words", async () => {
    const { events, params } = await run(effortPlan("deepseek", "max"), [
      thoughtTooLong,
      thoughtTooLong,
    ]);
    expect(params).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ event: "done", data: { unanswered: true } });
  });

  it("is not published as the few words that came after the thinking", async () => {
    const fragment: StreamEvent[] = [
      { type: "reasoning", chars: 30_000 },
      { type: "content", text: "The shielded pool holds " },
      done({ finishReason: "length" }),
    ];
    const { events, efforts } = await run(effortPlan("deepseek", "high"), [
      [...fragment],
      text("The whole answer."),
    ]);
    expect(efforts).toEqual(["high", "none"]);
    const shown = events.slice(events.findLastIndex((e) => e.event === "reset") + 1);
    expect(shown.flatMap((e) => (e.event === "delta" ? [e.data.text] : [])).join("")).toBe(
      "The whole answer.",
    );
    expect(events.at(-1)).toMatchObject({ data: { stopReason: "complete" } });
  });

  it("never runs a lookup the limit cut in half", async () => {
    const half = done({
      finishReason: "length",
      toolCalls: [{ id: "c0", name: "chain_status", arguments: '{"a":' }],
    });
    const { params, answer, efforts } = await run(effortPlan("deepseek", "max"), [
      [{ type: "content", text: "Looking up" }, half],
      text("the answer"),
    ]);
    expect(efforts).toEqual(["max", "none"]);
    expect(params[1]!.messages.some((m) => m.role === "tool" || "tool_calls" in m)).toBe(false);
    expect(params[1]!.tools).toHaveLength(1);
    expect(answer).toContain("the answer");
  });

  it("is told apart from an empty reply that finished, which has all it needs", async () => {
    const { params } = await run(effortPlan("deepseek", "high"), [
      lookups(1),
      [done()],
      text("the answer"),
    ]);
    expect(params[2]!.tools).toEqual([]);
    expect(params[2]!.effort).toBe("high");
  });
});

describe("an answer longer than the browser may send back", () => {
  it("is cut at the cap and says so, and its tokens are still counted", async () => {
    const long = Array.from({ length: 40 }, () => ({
      type: "content" as const,
      text: "word ".repeat(100),
    }));
    const { answer, events } = await run(effortPlan("deepseek", "max"), [[...long, done()]]);
    expect(answer.length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
    expect(answer.length).toBeGreaterThan(MAX_ANSWER_CHARS - 10);
    expect(events.at(-1)).toMatchObject({ event: "done", data: { stopReason: "length" } });
    expect(MAX_ANSWER_CHARS).toBe(MAX_OUTPUT_TOKENS * 4);
  });
});

describe("a call that never reports its cost", () => {
  it("is counted by what it was sent and what it streamed", async () => {
    const stop = new AbortController();
    const charged: number[] = [];
    const streamer = async function* (): AsyncGenerator<StreamEvent> {
      yield { type: "reasoning", chars: 40_000 };
      stop.abort();
      throw new DOMException("aborted", "AbortError");
    };
    const turn = runAgentTurn(
      {
        streamer,
        tools,
        plan: effortPlan("kimi", "max"),
        onUsage: (u) => charged.push(u.promptTokens, u.completionTokens),
      },
      [{ role: "user", content: "a question" }],
      stop.signal,
    );
    await expect(
      (async () => {
        for await (const event of turn) void event;
      })(),
    ).rejects.toThrow();
    expect(charged).toHaveLength(2);
    expect(charged[0]).toBeGreaterThan(10_000);
    expect(charged[1]).toBe(10_000);
  });
});
