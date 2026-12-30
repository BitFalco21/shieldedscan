import { describe, expect, it } from "vitest";
import { LABEL_FLOW_LAG_BLOCKS, type LabelFlowAggregates } from "../label-flows";
import {
  V1_EXCHANGE_FLOWS_PATH,
  V1_EXCHANGE_MOVEMENTS_PATH,
  buildExchangeFlows,
  indexFlows,
  v1ExchangeFlowsRoutes,
} from "../v1/exchange-flows";
import { parseSeriesWindow } from "../v1/analytics-series";

const DAY = 86_400;
/** 2026-11-01 as a day number, and its next days. */
const D = Date.UTC(2026, 10, 1) / 1000 / DAY;
const day = (k: number) => new Date((D + k) * DAY * 1000).toISOString().slice(0, 10);

/** Days D..D+4 have ended at heights 100, 200, …; the caps decide which count. */
function agg(over: Partial<LabelFlowAggregates> = {}): LabelFlowAggregates {
  return {
    caps: new Map<string, number | null>([
      ["binance", 350],
      ["kraken", 360],
      ["coinbase", 400],
      ["gemini", 400],
      ["okx", 400],
      ["kucoin", 400],
      ["bitget", 400],
      ["gate", 400],
      ["bridge", 400],
      ["other", 400],
    ]),
    dayLastHeight: new Map([0, 1, 2, 3, 4].map((k) => [D + k, (k + 1) * 100])),
    days: [
      { day: D, exchange: "binance", direction: "in", txs: 3, zat: 1_000 },
      { day: D, exchange: "binance", direction: "out", txs: 1, zat: 600 },
      { day: D, exchange: "binance", direction: "internal", txs: 2, zat: 7 },
      { day: D, exchange: "kraken", direction: "in", txs: 1, zat: 400 },
      { day: D + 1, exchange: "binance", direction: "in", txs: 1, zat: 50 },
      // Past the counted days: never in an answer.
      { day: D + 3, exchange: "binance", direction: "in", txs: 9, zat: 9_999 },
    ],
    parts: [
      {
        day: D,
        exchange: "binance",
        direction: "in",
        kind: "transparent",
        counterpart: null,
        zat: 700,
      },
      {
        day: D,
        exchange: "binance",
        direction: "in",
        kind: "shielded",
        counterpart: null,
        zat: 300,
      },
      {
        day: D,
        exchange: "binance",
        direction: "out",
        kind: "transparent",
        counterpart: null,
        zat: 190,
      },
      {
        day: D,
        exchange: "binance",
        direction: "out",
        kind: "exchange",
        counterpart: "kraken",
        zat: 400,
      },
      { day: D, exchange: "binance", direction: "out", kind: "fee", counterpart: null, zat: 10 },
      {
        day: D,
        exchange: "kraken",
        direction: "in",
        kind: "exchange",
        counterpart: "binance",
        zat: 400,
      },
      {
        day: D + 1,
        exchange: "binance",
        direction: "in",
        kind: "mixed",
        counterpart: null,
        zat: 50,
      },
    ],
    unresolved: new Map(),
    ...over,
  };
}

const win = (q: Record<string, string>) => parseSeriesWindow(q);

describe("buildExchangeFlows", () => {
  it("counts whole days only, each once every block in it is below every counted cap", () => {
    // The lowest cap is 350: days ending at 100, 200 and 300 count, the one ending at 400 does not.
    const r = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(0), to: day(10), interval: "day" }),
      {
        exchange: null,
      },
    );
    expect(r.data.counted).toEqual({ from: day(0), to: day(2) });
    expect(r.data.points.map((p) => p.periodStart)).toEqual([day(0), day(1), day(2)]);
    expect(r.data.totals.exchanges.binance!.in.value.zat).toBe(1_050);
    expect(r.coverage.notes.join(" ")).toContain(`Counted through ${day(2)}`);
  });

  it("marks the period the count stops inside, and states nothing past it", () => {
    const r = buildExchangeFlows(indexFlows(agg()), win({ from: day(0), interval: "month" }), {
      exchange: null,
    });
    expect(r.data.points).toHaveLength(1);
    expect(r.data.points[0]).toMatchObject({ periodStart: day(0), through: day(2) });
  });

  it("leaves a move between two exchanges out of allExchanges, and states it apart", () => {
    const r = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(0), to: day(1), interval: "day" }),
      {
        exchange: null,
      },
    );
    const all = r.data.totals.allExchanges!;
    // In: Binance 1,000 + Kraken 400, less Kraken's 400 from Binance.
    expect(all.in.value.zat).toBe(1_000);
    // Out: Binance's 600 less the 400 it sent Kraken; the fee left the exchanges and stays.
    expect(all.out.value.zat).toBe(200);
    expect(all.betweenExchanges.zat).toBe(400);
    expect(all.out.parts!.map((p) => p.kind)).toEqual(["transparent", "fee"]);
    // Each exchange still shows its own side of it.
    expect(r.data.totals.exchanges.binance!.out.parts!).toContainEqual({
      kind: "exchange",
      exchange: "kraken",
      value: { zat: 400, zec: "0.00000400" },
    });
  });

  it("reports internal moves apart, so in − out − their fee is the change in reserves", () => {
    const r = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(0), to: day(1), interval: "day" }),
      {
        exchange: "binance",
      },
    );
    const b = r.data.totals.exchanges.binance!;
    expect(b.internal).toEqual({ txs: 2, fee: { zat: 7, zec: "0.00000007" } });
    expect(b.in.value.zat - b.out.value.zat - b.internal.fee.zat).toBe(393);
    expect(r.data.totals).not.toHaveProperty("allExchanges");
  });

  it("says an exchange it cannot count is unmeasured, never zero, and drops allExchanges", () => {
    const caps = agg().caps;
    caps.set("okx", null);
    const r = buildExchangeFlows(
      indexFlows(agg({ caps })),
      win({ from: day(0), to: day(10), interval: "day" }),
      {
        exchange: null,
      },
    );
    expect(r.data.totals.exchanges.okx).toBeNull();
    expect(r.unknowns["data.totals.exchanges.okx"]).toBe("unmeasured");
    expect(r.data.totals.allExchanges).toBeNull();
    expect(r.unknowns["data.totals.allExchanges"]).toBe("unmeasured");
    expect(r.coverage.notes.join(" ")).toContain("Not counted yet: OKX");
  });

  it("never states a zero for an exchange before its first labelled address moved", () => {
    // Kraken's first movement is moved to D + 2: D and D + 1 are days we could not see it.
    const base = agg();
    const later = agg({
      days: base.days.map((r) => (r.exchange === "kraken" ? { ...r, day: D + 2 } : r)),
      parts: base.parts.map((r) => (r.exchange === "kraken" ? { ...r, day: D + 2 } : r)),
    });
    const before = buildExchangeFlows(
      indexFlows(later),
      win({ from: day(0), to: day(2), interval: "day" }),
      { exchange: null },
    );
    expect(before.data.totals.exchanges.kraken).toBeNull();
    expect(before.unknowns["data.totals.exchanges.kraken"]).toBe("unmeasured");
    expect(before.data.points.map((p) => p.exchanges.kraken)).toEqual([null, null]);
    expect(before.coverage.status).toBe("partial");
    expect(before.coverage.notes.join(" ")).toContain(`Kraken ${day(2)}`);
    // The exchanges we do see still add up.
    expect(before.data.totals.exchanges.binance!.in.value.zat).toBe(1_050);
    expect(before.data.totals.allExchanges).not.toBeNull();

    // A window reaching its first day states it, from that day on.
    const across = buildExchangeFlows(
      indexFlows(later),
      win({ from: day(0), to: day(3), interval: "day" }),
      { exchange: "kraken" },
    );
    expect(across.exchanges).toEqual([{ id: "kraken", name: "Kraken", firstActive: day(2) }]);
    expect(across.data.totals.exchanges.kraken!.in.value.zat).toBe(400);
    expect(across.data.points.map((p) => p.exchanges.kraken?.in.zat ?? null)).toEqual([
      null,
      null,
      400,
    ]);
  });

  it("states no figure, and says why, for a window where no day is counted", () => {
    const early = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(-400), to: day(-390), interval: "day" }),
      { exchange: null },
    );
    expect(early.data.counted).toBeNull();
    expect(early.data.totals.allExchanges).toBeNull();
    expect(early.data.totals.exchanges.binance).toBeNull();
    expect(early.unknowns["data.totals.allExchanges"]).toBe("unmeasured");
    expect(early.coverage.notes.join(" ")).toMatch(/Not visible before the first use.*Binance/);

    // Past the last day counted: the blocks are not deep enough yet, so nothing moved is not known.
    const late = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(300), to: day(301), interval: "day" }),
      { exchange: null },
    );
    expect(late.data.counted).toBeNull();
    expect(late.data.totals.allExchanges).toBeNull();
    expect(late.data.totals.exchanges.binance).toBeNull();
    expect(late.coverage.notes.join(" ")).toMatch(/Counted through/);
  });

  it("states a quiet day after an exchange's first use as zero", () => {
    const r = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(1), to: day(2), interval: "day" }),
      { exchange: "kraken" },
    );
    expect(r.data.totals.exchanges.kraken!.in).toMatchObject({ txs: 0, value: { zat: 0 } });
    expect(r.coverage.notes.join(" ")).not.toContain("Not visible before");
  });

  it("does not cut every exchange back to one still walking a new address", () => {
    const caps = agg().caps;
    caps.set("gate", 350 - LABEL_FLOW_LAG_BLOCKS - 1);
    const r = buildExchangeFlows(
      indexFlows(agg({ caps })),
      win({ from: day(0), to: day(10), interval: "day" }),
      {
        exchange: null,
      },
    );
    expect(r.data.totals.exchanges.gate).toBeNull();
    expect(r.data.counted).toEqual({ from: day(0), to: day(2) });
  });

  it("names unresolved transactions in the window", () => {
    const r = buildExchangeFlows(
      indexFlows(agg({ unresolved: new Map([[D, 2]]) })),
      win({ from: day(0), to: day(10), interval: "day" }),
      { exchange: null },
    );
    expect(r.coverage.status).toBe("partial");
    expect(r.coverage.notes.join(" ")).toContain("2 transaction(s)");
  });
});

describe("buildExchangeFlows, shape", () => {
  it("states parts on the window's totals only, never per period", () => {
    const r = buildExchangeFlows(
      indexFlows(agg()),
      win({ from: day(0), to: day(10), interval: "day" }),
      {
        exchange: null,
      },
    );
    const point = r.data.points[0]!;
    expect(point.exchanges.binance).toEqual({
      in: { zat: 1_000, zec: "0.00001000" },
      out: { zat: 600, zec: "0.00000600" },
      inTxs: 3,
      outTxs: 1,
    });
    expect(point.allExchanges).not.toHaveProperty("in.parts");
    expect(r.data.totals.exchanges.binance!.in.parts!.map((p) => p.kind)).toEqual([
      "transparent",
      "shielded",
      "mixed",
    ]);
  });

  it("marks a period the window starts inside", () => {
    const r = buildExchangeFlows(indexFlows(agg()), win({ from: day(1), interval: "month" }), {
      exchange: null,
    });
    expect(r.data.points[0]).toMatchObject({ periodStart: day(0), from: day(1), through: day(2) });
  });

  it("fails loudly on a sum a JS number would round", () => {
    const big = agg({
      days: [
        { day: D, exchange: "binance", direction: "in", txs: 1, zat: 2 ** 53 },
        { day: D + 1, exchange: "binance", direction: "in", txs: 1, zat: 2 ** 53 },
      ],
      parts: [],
    });
    expect(() =>
      buildExchangeFlows(indexFlows(big), win({ from: day(0), to: day(10), interval: "day" }), {
        exchange: null,
      }),
    ).toThrow(/2\^53/);
  });

  it("notes another group still walking even when one exchange is asked for", () => {
    const caps = agg().caps;
    caps.set("kraken", null);
    const r = buildExchangeFlows(
      indexFlows(agg({ caps })),
      win({ from: day(0), to: day(10), interval: "day" }),
      {
        exchange: "binance",
      },
    );
    expect(r.coverage.notes.join(" ")).toContain("still being walked");
    expect(r.data.totals.exchanges.binance).not.toBeNull();
  });
});

describe("the routes", () => {
  const largest = async () => ({
    caps: agg().caps,
    rows: [
      {
        txid: "a".repeat(64),
        exchange: "binance",
        direction: "out" as const,
        zat: 600,
        height: 120,
        timestamp: D * DAY + 10,
        parts: [{ kind: "exchange", exchange: "kraken", zat: 400 }],
      },
    ],
  });
  const app = (load: () => Promise<LabelFlowAggregates | null>) =>
    v1ExchangeFlowsRoutes({ pool: {} as never, load, largest, now: () => (D + 6) * DAY * 1000 });

  it("answers the flows and echoes the query", async () => {
    const res = await app(async () => agg()).request(
      `${V1_EXCHANGE_FLOWS_PATH}?from=${day(0)}&to=${day(10)}&interval=day&exchange=binance`,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.query).toEqual({ from: day(0), to: day(10), interval: "day", exchange: "binance" });
    expect(Object.keys(body.data.totals.exchanges)).toEqual(["binance"]);
  });

  it("refuses an unknown parameter and an unknown exchange", async () => {
    const a = app(async () => agg());
    expect((await a.request(`${V1_EXCHANGE_FLOWS_PATH}?bogus=1`)).status).toBe(400);
    expect((await a.request(`${V1_EXCHANGE_FLOWS_PATH}?exchange=ftx`)).status).toBe(400);
  });

  it("answers 503 while the flows cannot be read, and asks again next time", async () => {
    let calls = 0;
    const a = app(async () => {
      calls += 1;
      return calls === 1 ? null : agg();
    });
    const first = await a.request(V1_EXCHANGE_FLOWS_PATH);
    expect(first.status).toBe(503);
    expect(first.headers.get("Retry-After")).toBe("60");
    expect((await a.request(V1_EXCHANGE_FLOWS_PATH)).status).toBe(200);
  });

  it("lists the largest movements with their parts, bounded", async () => {
    const a = app(async () => agg());
    const res = await a.request(`${V1_EXCHANGE_MOVEMENTS_PATH}?direction=out&limit=5`);
    const body = await res.json();
    expect(body.items[0]).toMatchObject({
      exchange: "binance",
      direction: "out",
      value: { zat: 600 },
      day: day(0),
      parts: [{ kind: "exchange", exchange: "kraken", value: { zat: 400 } }],
    });
    // The ranking does not need the daily sums, so it outlives their failure and says what it lacks.
    const alone = app(async () => {
      throw new Error("statement timeout");
    });
    const partial = await alone.request(`${V1_EXCHANGE_MOVEMENTS_PATH}?limit=5`);
    expect(partial.status).toBe(200);
    const said = await partial.json();
    expect(said.items).toHaveLength(1);
    expect(said.coverage.status).toBe("partial");
    expect(said.coverage.notes.join(" ")).toMatch(/could not be read/);
    // Kept for seconds, never for the hour a whole answer is.
    expect(partial.headers.get("Cache-Control")).toContain("s-maxage=15");
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=3600");
    expect((await a.request(`${V1_EXCHANGE_MOVEMENTS_PATH}?limit=26`)).status).toBe(400);
    expect((await a.request(`${V1_EXCHANGE_MOVEMENTS_PATH}?direction=internal`)).status).toBe(400);
  });
});
