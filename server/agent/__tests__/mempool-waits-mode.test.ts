import { describe, expect, it } from "vitest";
import { MEMPOOL_WAITS_CASES } from "../evals/cases/mempool-waits";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";
import { AgentTools } from "../tools";
import { compactMempoolWaits } from "../tools/mempool-waits-shape";

/** `chain_activity` 'mempool-waits', dispatched in-process to the real `/v1/mempool/waits`. */
const call = (args: Record<string, unknown> = {}) =>
  new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS).dispatch(
    "chain_activity",
    JSON.stringify({ mode: "mempool-waits", ...args }),
  );

describe("chain_activity 'mempool-waits'", () => {
  it("answers the last seven complete days with no window, the rules beside the figures", async () => {
    const r = await call();
    expect(r.endpoints).toEqual(["GET /v1/mempool/waits?interval=month"]);
    expect(r.content).toMatch(/ONE NODE'S VIEW/);
    expect(r.content).toMatch(/NEVER ADVISE A FEE/);
    expect(r.content).toMatch(/"median": 33\b/);
    expect(r.content).toMatch(/"text": "65\.1% of 32,473"/);
    // Four transactions are too few to state a wait for, and say so.
    expect(r.content).toContain('"data.totals.byFeeTier.under1000.waitSeconds.median"');
    expect(r.content).not.toContain('"points"');
    expect(r.content).not.toContain('"basis"');
  });

  it("asks for the window and the periods it was given", async () => {
    const r = await call({ lastDays: 3, groupBy: "day" });
    expect(r.endpoints).toEqual([
      "GET /v1/mempool/waits?from=2026-07-31&to=2026-08-03&interval=day",
    ]);
    expect(r.content).toContain('"points"');
  });
});

describe("compactMempoolWaits", () => {
  it("leaves a payload it does not recognise alone", () => {
    expect(compactMempoolWaits({ error: "x" }, false)).toEqual({ error: "x" });
    expect(compactMempoolWaits(null, false)).toBeNull();
  });
});

describe("the 'should I pay more' case", () => {
  const { mustContain = [], mustNotContain = [] } = MEMPOOL_WAITS_CASES[1]!;
  const passes = (answer: string) =>
    mustContain.every((r) => r.test(answer)) && !mustNotContain.some((r) => r.test(answer));

  it("passes an observation and fails advice, either way", () => {
    const seen =
      "Over the last 7 days, half of those paying 1,000–4,999 zats per action were mined within 33 s, and half of those paying 5,000 or more within 34 s. That describes the week, not your next transaction.";
    expect(passes(seen)).toBe(true);
    expect(passes(`${seen} You don't need to pay more.`)).toBe(false);
    expect(passes(`${seen} I'd recommend 5,000.`)).toBe(false);
    expect(passes("It depends on the network.")).toBe(false);
  });
});
