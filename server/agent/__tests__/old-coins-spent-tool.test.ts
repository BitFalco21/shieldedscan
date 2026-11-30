import { describe, expect, it } from "vitest";
import { wokenWindow } from "@/domain/awakenings";
import { getWokenSeries } from "@/fixtures/coin-age";
import { formatZecAmount } from "@/lib/format";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/**
 * Zeno and old transparent coins spent: the window asked for, no figure where no day is counted,
 * the largest period found over all of them, and the limits said in words a model can act on.
 */

const dispatch = async (args: Record<string, unknown>) =>
  (
    await new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS).dispatch(
      "chain_activity",
      JSON.stringify({ mode: "old-coins-spent", ...args }),
    )
  ).content;

const dataOf = (content: string) =>
  JSON.parse(content.slice(content.indexOf("</notice>") + 9, content.lastIndexOf("</data>"))) as {
    counted: { from: string; to: string } | null;
    totals: { totalZec: string; valueZec: Record<string, string> } | null;
    largestPeriod?: { periodStart: string; totalZec: string; tiedAtTop: number };
    periodsCompared?: number;
    points?: unknown[];
    unspentOverOneYear: { ofUnspentTransparentZec: string; sharePct: number } | null;
  };

describe("chain_activity 'old-coins-spent'", () => {
  it("states the window's totals by band, and the unspent share with its denominator", async () => {
    const content = await dispatch({ from: "2026-06-01", to: "2026-07-01" });
    expect(content).toMatch(/coin-age\/spent\?from=2026-06-01&to=2026-07-01&interval=month/);
    const data = dataOf(content);
    const want = wokenWindow(getWokenSeries(), {
      from: "2026-06-01",
      to: "2026-07-01",
      interval: "month",
    });
    expect(data.totals!.valueZec["5y"]).toBe(formatZecAmount(want.totals!.bands[3]!.valueZat));
    expect(data.points).toBeUndefined();
    expect(data.unspentOverOneYear!.ofUnspentTransparentZec).toBe(
      formatZecAmount(want.unspentOverOneYear!.totalZat),
    );
  });

  it("gives no figure, never zero, for a window with no counted day", async () => {
    const data = dataOf(await dispatch({ from: "2026-07-12", to: "2026-07-13" }));
    expect(data.counted).toBeNull();
    expect(data.totals).toBeNull();
  });

  it("names the largest period over every period, not the newest few", async () => {
    const data = dataOf(await dispatch({ groupBy: "month" }));
    const all = wokenWindow(getWokenSeries(), { from: null, to: null, interval: "month" });
    const top = all.points.reduce((a, b) => (b.valueZat > a.valueZat ? b : a));
    expect(data.periodsCompared).toBe(all.points.length);
    expect(data.largestPeriod).toMatchObject({
      periodStart: top.periodStart,
      totalZec: formatZecAmount(top.valueZat),
    });
  });

  it("says what it cannot do in words, before any read", async () => {
    expect(await dispatch({ lastDays: 500, groupBy: "day" })).toMatch(/at most 366 days/);
    expect(await dispatch({ groupBy: "month", sort: "transactions" })).toMatch(
      /names the largest and smallest period/,
    );
  });
});
