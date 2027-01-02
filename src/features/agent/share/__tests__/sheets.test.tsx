import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type {
  LargestTable,
  PlotSeriesSpec,
  PlottedChart,
  PoolTable,
  ShownTable,
  TxCard,
} from "@/domain";
import * as cards from "../../testing/cards";
import * as tables from "../../testing/tables";
import { CardSheet } from "../CardSheet";
import { hasSheet } from "../../card-view";
import { chartWords, sheetTable, tableWords, txTitle } from "../sheet-view";
import { TableSheet } from "../TableSheet";

const text = (node: React.ReactElement) => render(node).container.textContent;

describe("a transaction's image", () => {
  it("puts an amount in the title only where one pool and one direction leave no doubt", () => {
    expect(txTitle(cards.SHIELDING_CARD)).toBe("16,113.79649 ZEC shielded");
    const two: TxCard = {
      ...cards.SHIELDING_CARD,
      pools: {
        ...cards.SHIELDING_CARD.pools,
        to: [
          { pool: "orchard", zat: 5 },
          { pool: "ironwood", zat: 7 },
        ],
      },
    };
    expect(txTitle(two)).toBe("Shielding transaction");
    for (const c of [cards.CROWDED_CARD, cards.HIDDEN_CARD, cards.MIGRATION_CARD]) {
      expect(txTitle(c)).not.toMatch(/\d/);
    }
  });

  it("does not say a pool gained what it lost", () => {
    // Transparent coins that did not cover the fee: the pool paid the rest, and nothing was shielded.
    const short: TxCard = {
      ...cards.SHIELDING_CARD,
      pools: { from: [{ pool: "ironwood", zat: 50_000 }], to: [], also: [] },
    };
    expect(txTitle(short)).toBe("Shielding transaction");
    expect(txTitle({ ...short, label: "UNSHIELDING" })).toBe("0.0005 ZEC unshielded");
  });

  it("never states a figure for what the chain hides or we do not hold", () => {
    expect(text(<CardSheet card={cards.HIDDEN_CARD} />)).toContain("amount encrypted");
    const sprout: TxCard = {
      ...cards.SHIELDING_CARD,
      pools: { from: [], to: [{ pool: "sprout", zat: "not-carried" }], also: [] },
    };
    expect(txTitle(sprout)).toBe("Shielding transaction");
    expect(text(<CardSheet card={sprout} />)).toContain("amount not in our index");
    expect(text(<CardSheet card={cards.CROWDED_CARD} />)).toContain("total not added up");
  });

  it("is not offered while the transaction is in no block", () => {
    expect(hasSheet(cards.PENDING_CARD)).toBe(false);
    expect(hasSheet(cards.SHIELDING_CARD)).toBe(true);
  });
});

describe("a table's image", () => {
  const pools = (n: number, reward: (i: number) => number | null): PoolTable => ({
    ...tables.POOLS_TABLE,
    request: { ...tables.POOLS_TABLE.request, sort: "reward", order: "highest" },
    blocks: 1_000,
    rows: (
      [
        "viabtc",
        "foundry",
        "f2pool",
        "antpool",
        "nicehash",
        "2miners",
        "luxor",
        "poolin",
        "slushpool",
        "kryptex",
        "zec-mining",
      ] as unknown as PoolTable["rows"][number]["id"][]
    )
      .slice(0, n)
      .map((id, i) => ({ id, blocks: 50, pct: 5, rewardZat: reward(i) })),
    rest: null,
  });
  const realIds = tables.POOLS_TABLE.rows.map((r) => r.id);

  it("adds the pools past the last line up, and leaves the sum unknown when one reward is", () => {
    const many = (unknown: boolean): PoolTable => {
      const t = pools(11, (i) => (unknown && i === 10 ? null : (20 - i) * 100_000_000));
      return { ...t, rows: t.rows.map((r) => ({ ...r, id: realIds[0]! })) };
    };
    const known = text(<TableSheet table={many(false)} />);
    // Nine pools named; the last two, 11 and 10 ZEC, in one line.
    expect(known).toContain("2 more pools10.0%21");
    expect(text(<TableSheet table={many(true)} />)).toContain("2 more pools10.0%not read");
  });

  it("cuts the largest transactions at ten, counts them so, and says when the cut splits a tie", () => {
    const row = tables.LARGEST_TABLE.rows[0]!;
    const of = (n: number, zat: (i: number) => number): LargestTable => ({
      ...tables.LARGEST_TABLE,
      rows: Array.from({ length: n }, (_, i) => ({ ...row, txid: `${i}`.repeat(64), zat: zat(i) })),
      tiedAtEnd: false,
    });
    const tied = sheetTable(of(12, (i) => (i < 9 ? 100 - i : 50))) as LargestTable;
    expect(tied.rows).toHaveLength(10);
    expect(tied.tiedAtEnd).toBe(true);
    expect(tableWords(tied).sub).toContain("10 of ");
    expect((sheetTable(of(12, (i) => 100 - i)) as LargestTable).tiedAtEnd).toBe(false);
  });

  it("prints every caveat the page prints, and nothing that goes stale", () => {
    for (const t of Object.values(tables) as ShownTable[]) {
      const w = tableWords({ ...t, unfinished: true } as ShownTable);
      expect(`${w.sub} ${w.note}`).not.toMatch(/today|so far|still running/);
      if (t.kind !== "largest-transactions") {
        expect(w.sub).toContain("read before the day ended");
        expect(w.sub).not.toMatch(/^Balance at the close/);
      }
    }
  });
});

describe("a chart's image", () => {
  const chart = (over: Partial<PlottedChart> = {}): PlottedChart => ({
    v: 2,
    type: "line",
    scale: "linear",
    grain: "month",
    timestamps: [1_793_491_200, 1_796_083_200, 1_798_761_600],
    series: [{ spec: { family: "fees", stat: "total" }, values: [1, 2, 3], floors: [0, 2] }],
    partialLast: true,
    reachesPresent: true,
    range: null,
    ...over,
  });

  it("names the periods drawn, the open one and the ones that are minimums", () => {
    const w = chartWords(chart());
    expect(w.title).toBe("Fees paid");
    expect(w.sub).toBe("Monthly · Nov 2026 to Jan 2027");
    expect(w.note).toContain("The last month had not ended.");
    expect(w.note).toContain("2 months are minimums");
  });

  it("is not named after a chart page that plots something else", () => {
    const line = (spec: PlotSeriesSpec) => ({ spec, values: [1, 2, 3], floors: [] });
    const supply = chartWords(
      chart({
        series: [
          line({ family: "supply", part: "transparent" }),
          line({ family: "supply", part: "circulating" }),
        ],
      }),
    );
    expect(supply.title).toBe("Transparent supply, Circulating supply");
    const top = line({ family: "mining", metric: "top1-share" });
    const coinbase = line({ family: "mining", metric: "shielded-coinbase-share" });
    expect(chartWords(chart({ series: [coinbase] })).note).not.toContain("miner");
    expect(chartWords(chart({ series: [top, coinbase] })).title).toContain(",");
  });

  it("gives a caveat to the lines it is true of, and to no other", () => {
    const line = (spec: PlotSeriesSpec) => ({ spec, values: [1, 2, 3], floors: [] });
    const swaps = line({ family: "crosschain", direction: "in", by: "chain", chain: "BTC" });
    const fees = line({ family: "fees", stat: "total" });
    expect(chartWords(chart({ series: [fees, swaps] })).note).toContain(
      "ZEC from Bitcoin: Public swap protocols only",
    );
    const top = line({ family: "mining", metric: "top1-share" });
    const coinbase = line({ family: "mining", metric: "shielded-coinbase-share" });
    expect(chartWords(chart({ series: [top, coinbase] })).note).toContain(
      "Largest miner's share of blocks: One miner can use several addresses",
    );
  });

  it("keeps the chart page's own caveat", () => {
    const spec = { family: "crosschain", direction: "in", by: "chain", chain: "BTC" } as const;
    const w = chartWords(chart({ series: [{ spec, values: [1, 2, 3], floors: [] }] }));
    expect(w.note).toContain("every figure is a minimum");
  });
});
