import { describe, expect, it } from "vitest";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/** `chain_history` over the fixture days: what it asks `/v1` for, and what the model is handed. */
const ask = (args: Record<string, unknown>) =>
  new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS).dispatch(
    "chain_history",
    JSON.stringify(args),
  );

describe("chain_history 'blocks'", () => {
  it("asks for one hour of a day as it was named", async () => {
    const r = await ask({ mode: "blocks", from: "2026-07-15T14:00Z", to: "2026-07-15T15:00Z" });
    expect(r.endpoints).toEqual([
      "GET /v1/analytics/blocks?from=2026-07-15T14%3A00Z&to=2026-07-15T15%3A00Z&interval=hour",
    ]);
    expect(r.content).toContain('"blocks": 48');
    expect(r.content).toContain('"feesZec": "0.0059256"');
    expect(r.content).not.toContain('"points"');
  });

  it("resolves the last hours from the clock, to the minute", async () => {
    const r = await ask({ mode: "blocks", lastHours: 1 });
    expect(r.endpoints).toEqual([
      "GET /v1/analytics/blocks?from=2026-08-03T09%3A14Z&to=2026-08-03T10%3A14Z&interval=hour",
    ]);
  });

  it("names the busiest hour, and counts one without a block as a zero", async () => {
    const r = await ask({
      mode: "blocks",
      from: "2026-07-15",
      to: "2026-07-16",
      groupBy: "hour",
    });
    expect(r.content).toMatch(/"mostTransactions": \{\s*"periodStart": "2026-07-15T/);
    expect(r.content).toMatch(
      /"fewestTransactions": \{\s*"periodStart": "2026-07-15T03:00Z",\s*"transactions": 0/,
    );
  });

  it("gives a longer window's longest gap from the stored days", async () => {
    const r = await ask({ mode: "blocks", from: "2026-07-01", to: "2026-08-01" });
    expect(r.endpoints).toEqual([
      "GET /v1/analytics/blocks?from=2026-07-01&to=2026-08-01&interval=month",
    ]);
    expect(r.content).toContain('"seconds": 1033');
  });

  it("says what a window cannot be, without a read", async () => {
    const refused = async (args: Record<string, unknown>) => {
      const r = await ask({ mode: "blocks", ...args });
      expect(r.endpoints, JSON.stringify(args)).toEqual([]);
      return r.content;
    };
    expect(await refused({ from: "2026-01-01", to: "2026-07-01", groupBy: "hour" })).toMatch(
      /at most 7 days/,
    );
    expect(await refused({ from: "2026-07-01T10:00Z" })).toMatch(/both are needed/);
    expect(await refused({ lastHours: 200 })).toMatch(/between 1 and 168/);
    expect(await refused({ lastHours: 2, lastDays: 1 })).toMatch(/two different periods/);
    expect(await refused({ groupBy: "day" })).toMatch(/at most 366 days/);
  });
});

describe("chain_history's other modes", () => {
  it("ranks by one public amount, with how many reached each", async () => {
    const r = await ask({ mode: "largest", by: "shielding", from: "2026-07-01", to: "2026-08-01" });
    expect(r.endpoints).toEqual([
      "GET /v1/analytics/largest?by=shielding&from=2026-07-01&to=2026-08-01&limit=5",
    ]);
    expect(r.content).toContain('"valueZec": "20,000.00"');
    expect(r.content).toContain("1,000 ZEC or more: 15");
    expect(r.content).toMatch(/NEVER CALL ONE "THE LARGEST ZCASH TRANSACTION"/);
    expect((await ask({ mode: "largest", by: "shielded" })).content).toMatch(/by must be/);
    expect((await ask({ mode: "largest", limit: 26 })).content).toMatch(/between 1 and 25/);
    expect((await ask({ mode: "largest", groupBy: "month" })).content).toMatch(/one window/);
  });

  it("states a version's share of its own denominator, ready to quote", async () => {
    const r = await ask({ mode: "versions", from: "2026-07-01", to: "2026-08-01" });
    expect(r.content).toContain("30.0% of 31,000");
    expect(r.content).not.toContain('"points"');
  });

  it("counts OP_RETURN outputs by month when asked to", async () => {
    const r = await ask({ mode: "output-types", from: "2026-07-01", groupBy: "month" });
    expect(r.endpoints).toEqual(["GET /v1/analytics/output-types?from=2026-07-01&interval=month"]);
    expect(r.content).toContain('"type": "nulldata"');
    expect(r.content).toContain('"points"');
    expect((await ask({ mode: "output-types", groupBy: "hour" })).content).toMatch(/below a day/);
  });
});

describe("chain_history 'holders' and 'top-holders'", () => {
  it("states each month as finished figures, with the change across the window", async () => {
    const r = await ask({ mode: "holders", from: "2021-01-01", to: "2022-01-01" });
    expect(r.endpoints).toEqual(["GET /v1/rich-list/months?from=2021-01-01&to=2022-01-01"]);
    expect(r.content).toContain('"addresses": "+1,100"');
    expect(r.content).toContain('"1,000 ZEC: 62"');
    expect(r.content).toContain("top 10: 465,500.00 ZEC, 25% of held");
  });

  it("keeps each December of a long window and says so", async () => {
    const r = await ask({ mode: "holders" });
    expect(r.content).toContain("each December");
    expect(r.content).toContain('"month": "2019-12"');
    expect(r.content).not.toContain('"month": "2019-11"');
  });

  it("lists one month's largest holders under the names the site prints", async () => {
    const r = await ask({ mode: "top-holders", month: "2021-06", limit: 3 });
    expect(r.endpoints).toEqual(["GET /v1/rich-list/months/2021-06?limit=3"]);
    expect(r.content).toContain("Gemini Cold Wallet");
    expect(r.content).toContain('"rank": 3');
  });

  it("refuses a month that is not over, without a read", async () => {
    for (const month of [undefined, "2026-08", "2016-09", "June 2021"]) {
      const r = await ask({ mode: "top-holders", month });
      expect(r.endpoints, String(month)).toEqual([]);
    }
  });
});

describe("lookup_address with balanceAt", () => {
  const address = "t1QAk5joXpnMb1nVStBKP7L1zM3Xh6tyHCW";
  const lookUp = (balanceAt: string) =>
    new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS).dispatch(
      "lookup_address",
      JSON.stringify({ address, balanceAt }),
    );

  it("reads the balance then, beside the summary", async () => {
    const r = await lookUp("2021-01-01");
    expect(r.endpoints).toContain(`GET /v1/addresses/${address}/balance?at=2021-01-01`);
    expect(r.content).toContain("52235.09982297");
  });

  it("refuses a day that is not over", async () => {
    expect((await lookUp("2026-08-03")).content).toMatch(/must be in the past/);
  });
});

describe("chain_history's size and its whole periods", () => {
  it("keeps the longest series within what a turn can carry", async () => {
    const window = { from: "2026-05-04", to: "2026-08-03", groupBy: "day" };
    for (const mode of ["blocks", "versions", "output-types"]) {
      const r = await ask({ mode, ...window });
      expect(r.content, mode).toContain('"pointsTotalPoints": 91');
      expect(r.content.length, mode).toBeLessThan(60_000);
    }
    expect((await ask({ mode: "holders" })).content.length).toBeLessThan(30_000);
  });

  it("never calls an hour that is not over the quietest", async () => {
    // 10:14 now: the 10:00 hour is fourteen minutes old.
    const r = await ask({ mode: "blocks", lastHours: 6, groupBy: "hour" });
    expect(r.content).toContain('"partial": true');
    const fewest = /"fewestTransactions": \{\s*"periodStart": "([^"]+)"/.exec(r.content)?.[1];
    expect(fewest).toBeDefined();
    expect(["2026-08-03T04:00Z", "2026-08-03T10:00Z"]).not.toContain(fewest);
  });
});
