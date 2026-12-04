import { describe, expect, it } from "vitest";
import { recentNodeHistory } from "../tools/enrich";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** Zeno and the node history: `chain_status` 'node-history', its own facet and note. */
describe("chain_status 'node-history'", () => {
  it("reads /v1/nodes/history with the note before the data", async () => {
    const { content } = await new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS).dispatch(
      "chain_status",
      JSON.stringify({ include: ["node-history"] }),
    );
    expect(content).toContain('source="GET /v1/nodes/history"');
    expect(content).toMatch(/NEVER named/);
    expect(content).toContain('"release": "1.4"');
    expect(content).toContain('"networkOperator": "DigitalOcean, LLC"');
    // The country record: per-day counts a "how many nodes in Germany" question reads.
    expect(content).toContain('"country": "Germany"');
    expect(content).toMatch(/"unplaced": \d+/);
    expect(content).toMatch(/fewer than `minNodes` that day \(perhaps none\)/);
  });

  it("keeps the first recorded day and the newest thirty, fourteen for countries", () => {
    const days = Array.from({ length: 50 }, (_, i) => ({ day: `d${i}` }));
    const trimmed = recentNodeHistory({
      data: { software: { days }, hosting: { days: days.slice(0, 5) }, countries: { days } },
    }) as {
      data: {
        software: { days: { day: string }[] };
        hosting: { days: unknown[] };
        countries: { days: { day: string }[] };
      };
    };
    expect(trimmed.data.software.days.map((d) => d.day)).toEqual([
      "d0",
      ...days.slice(-30).map((d) => d.day),
    ]);
    expect(trimmed.data.hosting.days).toHaveLength(5);
    expect(trimmed.data.countries.days.map((d) => d.day)).toEqual([
      "d0",
      ...days.slice(-14).map((d) => d.day),
    ]);
  });
});
