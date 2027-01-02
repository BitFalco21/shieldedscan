import { describe, expect, it } from "vitest";
import { ACCEPTS_CARDS, acceptsCards } from "@/domain";
import type { StreamEvent } from "../chat-client";
import { runAgentTurn, type AgentEvent } from "../loop";
import { AgentTools, type ToolResult } from "../tools";
import {
  ADDRESS_INFO,
  BLOCK,
  FIXTURE_NOW_MS,
  makeChain,
  makeV1,
  TX,
} from "../testing/fixture-world";

/** Cards through a whole turn with a scripted model: only to a page that draws them. */

type Call = [name: string, args: Record<string, unknown>];
const TX_CALL: Call = ["lookup_transaction", { txid: TX.txid }];
const ADDRESS_CALL: Call = ["lookup_address", { address: ADDRESS_INFO.address }];

const done = (calls: Call[] = []): StreamEvent => ({
  type: "done",
  finishReason: calls.length > 0 ? "tool_calls" : "stop",
  toolCalls: calls.map(([name, args], i) => ({
    id: `c${i}`,
    name,
    arguments: JSON.stringify(args),
  })),
  usage: null,
});

const BLOCK_CALL: Call = ["lookup_block", { heightOrHash: String(BLOCK.height) }];
/** The fixture's block, its list of transactions as long as its count of them. */
const WORLD = { block: { ...BLOCK, txids: [TX.txid, "1".repeat(64)] } };

/** Every result is too long for the turn to hold. */
class EndlessTools extends AgentTools {
  override async dispatch(...args: Parameters<AgentTools["dispatch"]>): Promise<ToolResult> {
    return { ...(await super.dispatch(...args)), content: "x".repeat(4_000_000) };
  }
}

async function run(
  rounds: Call[][],
  cards?: boolean,
  { Tools = AgentTools, answers = ["Answer."] } = {},
) {
  const turns: StreamEvent[][] = [
    ...rounds.map((calls) => [done(calls)]),
    ...answers.map((text): StreamEvent[] => [{ type: "content", text }, done()]),
  ];
  let last = "";
  const events: AgentEvent[] = [];
  for await (const e of runAgentTurn(
    {
      streamer: async function* (p) {
        last = JSON.stringify(p.messages);
        yield* turns.shift()!;
      },
      tools: new Tools(makeV1(WORLD), makeChain(), () => FIXTURE_NOW_MS),
      now: () => FIXTURE_NOW_MS,
      ...(cards === undefined ? {} : { cards }),
    },
    [{ role: "user", content: "q" }],
    new AbortController().signal,
  )) {
    events.push(e);
  }
  const shown = events.flatMap((e) => (e.event === "card" ? [e.data.kind] : []));
  return { order: events.map((e) => e.event), last, shown };
}

describe("a card in a turn", () => {
  it("comes after the answer and before the sources, and the model is told of it", async () => {
    const { order, shown, last } = await run([[TX_CALL]], true);
    expect(shown).toEqual(["transaction"]);
    expect(order.indexOf("card")).toBeGreaterThan(order.lastIndexOf("delta"));
    expect(order.indexOf("card")).toBeLessThan(order.indexOf("sources"));
    expect(last).toContain("The reader sees a card");
  });

  it("is neither sent nor mentioned to a page that does not ask for it", async () => {
    for (const cards of [undefined, false]) {
      const { shown, last } = await run([[TX_CALL]], cards);
      expect(shown).toEqual([]);
      expect(last).not.toContain("sees a card");
    }
  });

  it("is shown once however often it was read, and two subjects show two", async () => {
    expect((await run([[TX_CALL], [TX_CALL]], true)).shown).toEqual(["transaction"]);
    expect((await run([[TX_CALL], [ADDRESS_CALL]], true)).shown).toEqual([
      "transaction",
      "address",
    ]);
  });

  it("a third subject takes them all away, and the model is told to write the figures", async () => {
    const { shown, last } = await run([[TX_CALL, ADDRESS_CALL], [BLOCK_CALL]], true);
    expect(shown).toEqual([]);
    expect(last).toContain("the reader sees no card with it");
    expect((await run([[BLOCK_CALL]], true)).shown).toEqual(["block"]);
  });

  it("is not shown from a result the model never read", async () => {
    const { shown, last } = await run([[TX_CALL]], true, { Tools: EndlessTools });
    expect(last).toContain("too large to read");
    expect(shown).toEqual([]);
    expect(last).not.toContain("sees a card");
  });

  it("does not stand beside a closing that is no answer", async () => {
    const thinking = "The user wants the fee. Let me check the data again.";
    const { shown, order } = await run([[TX_CALL]], true, { answers: [thinking, thinking] });
    expect(order.at(-1)).toBe("done");
    expect(shown).toEqual([]);
  });
});

describe("how a page asks for cards", () => {
  it("is its Accept header, and nothing else's", () => {
    expect(acceptsCards(ACCEPTS_CARDS)).toBe(true);
    for (const other of [undefined, "", "*/*", "text/event-stream", "text/event-stream; cards=10"])
      expect(acceptsCards(other), String(other)).toBe(false);
  });
});
