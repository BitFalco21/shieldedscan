import { describe, expect, it } from "vitest";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";
import { compactFeeConvention } from "../tools/fee-convention-shape";
import { verifyFeeConventionEcho } from "../tools/verify";

/**
 * `chain_activity` 'fee-convention', dispatched in-process to the real `/v1/analytics/fee-convention`
 * route over the fixture tables.
 */
const tools = () => new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);
const call = (args: Record<string, unknown>) =>
  tools().dispatch("chain_activity", JSON.stringify({ mode: "fee-convention", ...args }));

describe("chain_activity 'fee-convention'", () => {
  it("reads the public route with the window asked for, and carries the rules beside it", async () => {
    const r = await call({ from: "2026-07-01", to: "2026-08-01" });
    expect(r.endpoints).toEqual([
      "GET /v1/analytics/fee-convention?from=2026-07-01&to=2026-08-01&interval=month",
    ]);
    expect(r.content).toMatch(/WALLET CONVENTION, not consensus/);
    expect(r.content).toMatch(/not evidence anyone followed ZIP 317/);
    // Shares arrive ready to quote, with their denominator.
    expect(r.content).toMatch(/"text": "\d+\.\d% of [\d,]+ measured"/);
    // Ungrouped: the totals alone.
    expect(r.content).not.toContain('"points"');
    // Every kind, mixed with its directions.
    expect(r.content).toContain('"fullyShielded"');
    expect(r.content).toContain('"unshielding"');
  });

  it("needs one kind per call when grouped, and maps 'shielded' to the API's word", async () => {
    const refused = await call({ from: "2026-07-01", to: "2026-08-01", groupBy: "day" });
    expect(refused.content).toMatch(/need one kind/);
    const r = await call({
      from: "2026-07-01",
      to: "2026-08-01",
      groupBy: "month",
      kind: "shielded",
    });
    expect(r.endpoints[0]).toContain("kind=fully-shielded");
    expect(r.content).toContain('"points"');
    expect(r.content).not.toContain('"transparent": {');
  });

  it("refuses a kind the route does not split by", async () => {
    const r = await call({ kind: "coinbase" });
    expect(r.content).toMatch(/must be transparent, mixed or shielded/);
  });
});

describe("verifyFeeConventionEcho", () => {
  const days = { from: "2026-07-01", to: "2026-08-01" };
  const payload = (query: Record<string, unknown>) => ({ query });
  it("accepts only the window, interval and kind asked for", () => {
    const q = { ...days, interval: "month", kind: "mixed" };
    expect(verifyFeeConventionEcho(payload(q), days, "month", "mixed")).toBeNull();
    expect(verifyFeeConventionEcho(payload({ ...q, kind: null }), days, "month", "mixed")).toMatch(
      /CANNOT BE USED/,
    );
    // An older route that does not echo the kind answers every kind: refused.
    const { kind: _k, ...noKind } = q;
    expect(verifyFeeConventionEcho(payload(noKind), days, "month", null)).toMatch(/CANNOT BE USED/);
    expect(
      verifyFeeConventionEcho(payload({ ...q, interval: "day" }), days, "month", "mixed"),
    ).toMatch(/CANNOT BE USED/);
  });
});

describe("compactFeeConvention", () => {
  it("prints a share below the display grain as <0.1%, never 0.0%", () => {
    const seg = {
      txs: 5000,
      measured: 5000,
      unmeasured: 0,
      atZip2009: { pct: 0.02, numerator: 1, denominator: 5000 },
    };
    const out = compactFeeConvention(
      { data: { totals: { byKind: { transparent: seg } } } },
      false,
    ) as { data: { totals: { byKind: { transparent: { atZip2009: { text: string } } } } } };
    expect(out.data.totals.byKind.transparent.atZip2009.text).toBe("<0.1% of 5,000 measured");
  });
});
