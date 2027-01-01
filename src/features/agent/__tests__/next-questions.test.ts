import { describe, expect, it } from "vitest";
import { classifySearchQuery, type PlottedChart } from "@/domain";
import { newExchange, type Exchange } from "../exchange";
import { MAX_NEXT_QUESTIONS, NEXT_QUESTIONS, nextQuestions } from "../next-questions";
import { START_CARDS } from "../start-questions";
import { EXCHANGES_TABLE, LARGEST_TABLE, POOLS_TABLE } from "../testing/tables";

const answered = (patch: Partial<Exchange>): Exchange => ({
  ...newExchange(1, "a question", 0),
  answer: "An answer.",
  status: "complete",
  ...patch,
});
const cites = (...hrefs: string[]) => ({ sources: hrefs.map((href) => ({ label: "x", href })) });
const offered = (patch: Partial<Exchange>, asked: string[] = []) =>
  nextQuestions(answered(patch), asked);

describe("the questions offered after an answer", () => {
  it("follow from what the answer was built with", () => {
    expect(offered({ tables: [EXCHANGES_TABLE] })[0]).toMatch(/gained or lost/);
    expect(offered({ tables: [POOLS_TABLE] })[0]).toMatch(/earned the most ZEC/);
    expect(offered({ tables: [LARGEST_TABLE] })[0]).toMatch(/shielded and transparent/);
    expect(offered(cites("/shielded"))[0]).toMatch(/pools changed over time/);
    const chart = { series: [{ spec: { family: "price" } }] } as unknown as PlottedChart;
    expect(offered({ charts: [chart] })[0]).toMatch(/halving day/);
  });

  it("offer the table's other order, never the one on screen", () => {
    const bySort = (sort: "held" | "change") =>
      offered({
        tables: [{ ...EXCHANGES_TABLE, request: { ...EXCHANGES_TABLE.request, sort } }],
      });
    expect(bySort("held").join()).not.toMatch(/hold the most/);
    expect(bySort("change").join()).not.toMatch(/gained or lost/);
    expect(bySort("change")[0]).toMatch(/hold the most/);
    const pools = (sort: "blocks" | "reward") =>
      offered({ tables: [{ ...POOLS_TABLE, request: { ...POOLS_TABLE.request, sort } }] });
    expect(pools("blocks").join()).not.toMatch(/found the most/);
    expect(pools("reward").join()).not.toMatch(/earned the most/);
  });

  it("are at most three, each once, and never one already asked", () => {
    const all = offered({ tables: [EXCHANGES_TABLE, POOLS_TABLE], ...cites("/shielded") });
    expect(all).toHaveLength(MAX_NEXT_QUESTIONS);
    expect(new Set(all).size).toBe(all.length);
    const again = offered({ tables: [EXCHANGES_TABLE, POOLS_TABLE] }, [
      `  ${all[0]!.toUpperCase().replace("?", "")} `,
    ]);
    expect(again).not.toContain(all[0]);
    expect(again).toHaveLength(MAX_NEXT_QUESTIONS);
  });

  it("are withheld from an answer that did not arrive whole, and from a subject with none near", () => {
    const tables = [EXCHANGES_TABLE];
    for (const patch of [
      { status: "failed" },
      { status: "truncated" },
      { status: "streaming" },
      { unanswered: true },
      { stopped: true },
      { answer: " " },
    ] as Partial<Exchange>[]) {
      expect(offered({ tables, ...patch }), JSON.stringify(patch)).toEqual([]);
    }
    expect(offered({})).toEqual([]);
    expect(offered(cites("/privacy", "https://zips.z.cash/"))).toEqual([]);
  });

  it("never carry an address, a transaction or a block, which may be the reader's own", () => {
    expect(NEXT_QUESTIONS.length).toBeGreaterThan(START_CARDS.length);
    const own = ["hash64", "transparent-address", "shielded-address", "post-quantum-address"];
    for (const question of NEXT_QUESTIONS) {
      for (const word of question.split(/[\s?,.]+/)) {
        expect(own, word).not.toContain(classifySearchQuery(word).type);
      }
      // A day count, never a height.
      expect(question).not.toMatch(/\d{4}/);
    }
  });
});
