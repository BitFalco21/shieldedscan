import { describe, expect, it } from "vitest";
import type { ChainMonthPoint, FeeTotalSeries, MinerShareMonth } from "@/domain";
import { chartData, type ChartData } from "../../chart-data";
import { chartTable } from "../../chart-table";
import { hasImage } from "../has-image";
import { imageCaption } from "../image-caption";

const at = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;
const ASOF = at("2027-01-02") + 14 * 3_600;

const months = (...days: string[]) =>
  days.map(
    (d) =>
      ({ timestamp: at(d), transparentTxs: 1, mixedTxs: 1, shieldedTxs: 1 }) as ChainMonthPoint,
  );

describe("the words on a chart's image", () => {
  it("names the days drawn and when they were read", () => {
    const c = imageCaption(
      "transactions-by-kind",
      chartData({ months: months("2026-10-01", "2026-11-01", "2026-12-01"), asOf: ASOF }),
      "all",
    );
    expect(c.sub).toContain("monthly · Oct 2026 to Dec 2026");
    expect(c.note).toContain("Coinbase transactions are left out.");
    expect(c.note).toContain("Read 2027-01-02 14:00 UTC.");
    expect(c.note).not.toContain("had not ended");
  });

  it("says when the last period was still open", () => {
    const c = imageCaption(
      "transactions-by-kind",
      chartData({ months: months("2026-12-01", "2027-01-01"), asOf: ASOF }),
      "all",
    );
    expect(c.note).toContain("The last month had not ended.");
  });

  it("gives no image where the read has no time or too little was measured", () => {
    const two = months("2026-11-01", "2026-12-01");
    expect(hasImage("transactions-by-kind", chartData({ months: two, asOf: ASOF }), "all")).toBe(
      true,
    );
    expect(hasImage("transactions-by-kind", chartData({ months: two }), "all")).toBe(false);
    for (const some of [null, [], two.slice(1)]) {
      const data = chartData({ months: some, asOf: ASOF });
      expect(hasImage("transactions-by-kind", data, "all")).toBe(false);
    }
  });

  it("gives no image of the issuance schedule alone, and does not fail on it", () => {
    const halving = { height: 3_700_000 } as unknown as NonNullable<ChartData["halving"]>;
    const data = chartData({ supply: [], halving, asOf: ASOF });
    expect(chartTable("supply-issuance", data, "all")).not.toBeNull();
    expect(hasImage("supply-issuance", data, "all")).toBe(false);
  });

  it("names a last month short of days even when the next one has no row yet", () => {
    const month = (d: string, days: number) =>
      ({
        timestamp: at(d),
        blocks: 100,
        top1Blocks: 30,
        top3Blocks: 60,
        top10Blocks: 90,
        shieldedBlocks: 5,
        days,
      }) as MinerShareMonth;
    const { note } = imageCaption(
      "miner-concentration",
      chartData({
        minerShares: [month("2026-11-01", 30), month("2026-12-01", 30)],
        asOf: at("2027-01-01") + 600,
      }),
      "all",
    );
    expect(note).toContain("1 month is counted only in part.");
    expect(note).not.toContain("had not ended");
  });

  it("counts the fee totals that leave blocks out, which the page says on hover only", () => {
    const point = (d: string, blocksCovered: number) => ({
      timestamp: at(d),
      feeZat: 5,
      blocks: 10,
      blocksCovered,
    });
    const words = (...covered: number[]) =>
      imageCaption(
        "fee-totals",
        chartData({
          feeTotals: {
            monthly: covered.map((n, i) => point(`2026-0${i + 1}-01`, n)),
            daily: [],
          } as unknown as FeeTotalSeries,
          asOf: ASOF,
        }),
        "all",
      ).note;
    expect(words(10, 10)).not.toContain("leave");
    expect(words(10, 9, 10)).toContain("1 month leaves out blocks");
    expect(words(8, 9, 10)).toContain("2 months leave out blocks");
  });

  it("counts a month of blocks that is short of days, the running one apart", () => {
    const month = (d: string, days: number) =>
      ({
        timestamp: at(d),
        blocks: 100,
        top1Blocks: 30,
        top3Blocks: 60,
        top10Blocks: 90,
        shieldedBlocks: 5,
        days,
      }) as MinerShareMonth;
    const note = imageCaption(
      "miner-concentration",
      chartData({
        minerShares: [month("2026-11-01", 12), month("2026-12-01", 31), month("2027-01-01", 2)],
        asOf: ASOF,
      }),
      "all",
    ).note;
    expect(note).toContain("1 month is counted only in part.");
    expect(note).toContain("The last month had not ended.");
  });
});
