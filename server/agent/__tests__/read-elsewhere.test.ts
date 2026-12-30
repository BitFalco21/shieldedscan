import { describe, expect, it } from "vitest";
import { AgentTools } from "../tools";
import { withoutReadElsewhere } from "../tools/read-elsewhere";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** What a `/v1` answer carries that the agent reads elsewhere is left out of what it is shown. */
describe("fields the agent reads elsewhere", () => {
  it("are gone from the reorg summary, which stands beside the private rate and weeks", async () => {
    const { content } = await new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS).dispatch(
      "chain_status",
      JSON.stringify({ include: ["reorgs"] }),
    );
    const summary = /source="GET \/v1\/reorgs\/summary"[^>]*>\n([\s\S]*?)\n<\/data>/.exec(content);
    const body = JSON.parse(summary![1]!.slice(summary![1]!.indexOf("\n{")));
    expect(body).toHaveProperty("observedCount");
    // A null here would read as an outage next to the figure itself.
    for (const field of ["orphanRate", "weeks", "weeksAsOf"]) {
      expect(body).not.toHaveProperty(field);
      expect(body.unknowns ?? {}).not.toHaveProperty(field);
    }
  });

  it("take their reasons and their note with them, and leave the rest alone", () => {
    expect(
      withoutReadElsewhere("/v1/nodes", {
        data: { answering: 3, releases: { groups: [] } },
        notes: ["releases adds up to answering.", "A user agent is not verified."],
        unknowns: { "data.releases.groups.0.version": "nonexistent", "data.other": "unmeasured" },
      }),
    ).toEqual({
      data: { answering: 3 },
      notes: ["A user agent is not verified."],
      unknowns: { "data.other": "unmeasured" },
    });
  });

  it("keep coinbase out of the records, whose note says it is left out throughout", () => {
    expect(
      withoutReadElsewhere("/v1/analytics/records", {
        data: { fees: null, transactionsByKind: { coinbase: 9 } },
        unknowns: { "data.fees": "unmeasured" },
      }),
    ).toEqual({ data: { fees: null }, unknowns: { "data.fees": "unmeasured" } });
  });

  it("pass an answer of another shape through unchanged", () => {
    expect(withoutReadElsewhere("/v1/nodes", null)).toBeNull();
    expect(withoutReadElsewhere("/v1/chain", { weeks: 1 })).toEqual({ weeks: 1 });
  });
});
