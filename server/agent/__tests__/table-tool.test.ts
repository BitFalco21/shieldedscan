import { describe, expect, it } from "vitest";
import {
  parseShownTable,
  TABLE_RANGES,
  type ExchangeTable,
  type LargestTable,
  type PoolTable,
  type ShownTable,
} from "@/domain";
import { LARGEST_MEASURES } from "@/domain/day-facts";
import { AgentTools, sourceLinkFor } from "../tools";
import { SYSTEM_PROMPT } from "../prompt";
import { TABLE_CASES, TABLE_RECHECK_CASES, TABLE_THIRD_CASES } from "../evals/cases/tables";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";

/**
 * `make_table` against bodies shaped like the API's, awkward on purpose: an exchange first seen
 * inside the window, an unmeasured balance, a zero, a tie, an unfinished day. No model.
 */

const NOW = Date.UTC(2026, 11, 31, 10);
const zat = (n: number | null) => (n === null ? null : { zat: n, zec: "" });
const ZEC = 100_000_000;

const exchangesBody = (query: Record<string, unknown> = {}) => ({
  query: { from: "2026-12-02", to: null, interval: "month", exchange: null, ...query },
  coverage: { status: "partial", notes: ["The last point is today's unfinished UTC day."] },
  exchanges: [
    { id: "binance", name: "x", addresses: 11, firstActive: "2018-11-19" },
    { id: "coinbase", name: "x", addresses: 34, firstActive: "2024-11-22" },
    { id: "gemini", name: "x", addresses: 5, firstActive: "2019-12-13" },
    { id: "kraken", name: "x", addresses: 9, firstActive: "2026-03-02" },
    { id: "okx", name: "x", addresses: 2, firstActive: "2026-12-10" },
    { id: "kucoin", name: "x", addresses: 3, firstActive: "2025-07-08" },
    { id: "bitget", name: "x", addresses: 1, firstActive: "2026-11-04" },
    { id: "gate", name: "x", addresses: 2, firstActive: "2024-07-09" },
  ],
  data: {
    points: [
      {
        closing: { day: "2026-12-31", height: 3_734_411 },
        exchanges: {
          binance: zat(100 * ZEC),
          coinbase: zat(300 * ZEC),
          gemini: zat(0),
          kraken: zat(200 * ZEC),
          okx: zat(50 * ZEC),
          kucoin: zat(null),
          bitget: zat(1),
          gate: zat(20 * ZEC),
        },
        total: zat(null),
      },
    ],
    change: {
      from: { day: "2026-12-01", height: 3_632_687 },
      to: { day: "2026-12-31", height: 3_734_411 },
      exchanges: {
        binance: zat(-5 * ZEC),
        coinbase: zat(7 * ZEC),
        gemini: zat(-90 * ZEC),
        kraken: zat(0),
        okx: null,
        kucoin: null,
        bitget: zat(1),
        gate: zat(3 * ZEC),
      },
      total: zat(-85 * ZEC),
    },
  },
});

const poolsBody = () => ({
  query: { window: "30d" },
  coverage: { status: "complete", notes: [] },
  data: {
    window: {
      fromDay: "2026-12-02",
      toDay: "2026-12-31",
      daysComputed: 30,
      daysExpected: 30,
    },
    blocks: 1000,
    byKind: { noAddress: { blocks: 0 }, unrecorded: { blocks: 10 } },
    pools: [
      { id: "foundry", blocks: 400, reward: zat(9 * ZEC) },
      { id: "viabtc", blocks: 300, reward: zat(12 * ZEC) },
      { id: "f2pool", blocks: 100, reward: zat(null) },
    ],
    unattributed: { blocks: 150, reward: zat(4 * ZEC) },
    unnamedShieldedCoinbase: { blocks: 40, reward: zat(1 * ZEC) },
  },
});

const largestBody = () => ({
  query: { by: "shielding", from: null, to: null, limit: 10 },
  coverage: { status: "partial", notes: ["2026-12-31 is counted only up to 10:00Z."] },
  data: {
    transactions: ["a", "b", "c"].map((c, i) => ({
      rank: i + 1,
      txid: c.repeat(64),
      value: zat(i === 0 ? 2_000 * ZEC + 1 : 2_000 * ZEC),
      kind: "mixed",
      height: 100 + i,
      timestamp: 1_796_501_753,
    })),
    tiedAtEnd: true,
    counts: { transactions: 27_635, atLeast: [], unmeasured: 3 },
  },
});

/** One call against a fixed body; `paths` is what was read. */
async function table(args: Record<string, unknown>, body: unknown = {}, status = 200) {
  const paths: string[] = [];
  const tools = new AgentTools(
    {
      request: (path) => {
        paths.push(path);
        return new Response(JSON.stringify(body), { status });
      },
    },
    { request: () => new Response("", { status: 500 }) },
    () => NOW,
  );
  const result = await tools.dispatch("make_table", JSON.stringify(args));
  // The page accepts every table the server builds, unchanged, or an answer loses its table.
  if (result.table !== undefined) {
    expect(parseShownTable(JSON.parse(JSON.stringify(result.table)))).toEqual(result.table);
  }
  return { ...result, paths };
}
const refused = (r: { content: string; table?: ShownTable }) => {
  expect(r.table).toBeUndefined();
  return /reason="([a-z-]+)"/.exec(r.content)?.[1];
};

describe("what may be asked", () => {
  it.each([
    [{ table: "wallets" }, "bad-parameter"],
    [{ table: "exchanges", title: "Mine" }, "bad-parameter"],
    [{ table: "exchanges", rows: 3 }, "bad-parameter"],
    [{ table: "exchanges", by: "shielding" }, "bad-parameter"],
    [{ table: "exchanges", sort: "reward" }, "bad-parameter"],
    [{ table: "exchanges", only: ["viabtc"] }, "bad-parameter"],
    [{ table: "exchanges", only: [] }, "bad-parameter"],
    [{ table: "exchanges", range: "30d", from: "2026-12-01" }, "bad-parameter"],
    [{ table: "exchanges", sort: "change", range: "all" }, "window"],
    [{ table: "exchanges", from: "2027-02-01" }, "window"],
    [{ table: "exchanges", from: "2016-01-01" }, "window"],
    [{ table: "exchanges", from: "2026-12-05", to: "2026-12-05" }, "window"],
    [{ table: "exchanges", from: "2026-02-30" }, "bad-parameter"],
    [{ table: "mining-pools", from: "2026-11-01", to: "2026-12-01" }, "bad-parameter"],
    [{ table: "largest-transactions", range: "all" }, "bad-parameter"],
    [{ table: "largest-transactions", by: "shielding" }, "bad-parameter"],
    [
      { table: "largest-transactions", by: "shielding", range: "all", order: "lowest" },
      "bad-parameter",
    ],
    [{ table: "largest-transactions", by: "shielding", range: "all", rows: 26 }, "bad-parameter"],
  ])("refuses %j before reading anything", async (args, reason) => {
    const r = await table(args);
    expect(refused(r)).toBe(reason);
    expect(r.paths).toEqual([]);
  });

  it("counts today in a range, as the mining pools do, and ends an open window at today", async () => {
    const path = async (args: Record<string, unknown>) => (await table(args)).paths[0];
    expect(await path({ table: "exchanges", range: "7d" })).toBe(
      "/v1/labels/exchanges?from=2026-12-25&interval=month",
    );
    expect(await path({ table: "exchanges" })).toContain("from=2026-12-02");
    expect(await path({ table: "exchanges", from: "2026-12-01", to: "2027-01-01" })).toBe(
      "/v1/labels/exchanges?from=2026-12-01&interval=month",
    );
    expect(await path({ table: "mining-pools", range: "1y" })).toBe(
      "/v1/analytics/mining-pools?window=1y",
    );
    expect(await path({ table: "largest-transactions", by: "migration", range: "all" })).toBe(
      "/v1/analytics/largest?by=migration&limit=10",
    );
  });
});

describe("exchanges", () => {
  it("never calls a sum of the exchanges seen by the close the sum of all of them", async () => {
    // Before OKX and Bitget were first seen: the API's total is the other six's.
    const body = exchangesBody({ from: "2026-10-01", to: "2026-11-01" });
    const point = body.data.points[0]!;
    point.closing = { day: "2026-10-31", height: 3_537_000 };
    body.data.change.to = { ...point.closing };
    body.data.change.from = { day: "2026-09-30", height: 3_501_995 };
    Object.assign(point.exchanges, { okx: null, bitget: null, kucoin: zat(5 * ZEC) });
    Object.assign(body.data.change.exchanges, { okx: null, bitget: null, kucoin: zat(0) });
    point.total = zat(625 * ZEC);
    const r = await table({ table: "exchanges", from: "2026-10-01", to: "2026-11-01" }, body);
    expect((r.table as ExchangeTable).total).toMatchObject({ heldCovers: 6, changeCovers: 6 });
    expect(r.content).toContain('"exchange": "6 of 8"');
    expect(r.content).not.toContain("All 8");
    expect(r.content).toContain("The totals cover 6 of the 8 exchanges.");
    expect(r.content).toContain("first seen 2026-12-10");
  });

  const shown = async (args: Record<string, unknown> = {}) => {
    const r = await table({ table: "exchanges", ...args }, exchangesBody());
    expect(r.table, r.content).toBeDefined();
    return { t: r.table as ExchangeTable, content: r.content };
  };

  it("puts an unknown last in both orders, and never above a zero", async () => {
    const ids = async (args: Record<string, unknown>) =>
      (await shown(args)).t.rows.map((r) => r.id);
    expect((await ids({})).slice(-3)).toEqual(["bitget", "gemini", "kucoin"]);
    expect((await ids({ order: "lowest" })).slice(0, 2)).toEqual(["gemini", "bitget"]);
    expect((await ids({ order: "lowest" })).at(-1)).toBe("kucoin");
    const falls = await ids({ sort: "change", order: "lowest" });
    expect(falls.slice(0, 3)).toEqual(["gemini", "binance", "kraken"]);
    expect(falls.slice(-2).sort()).toEqual(["kucoin", "okx"]);
  });

  it("says first seen for an exchange new in the window and unavailable for one not read", async () => {
    const { content } = await shown();
    const rows = JSON.parse(/\[\s*\{[\s\S]*\]/.exec(content)![0]) as Record<string, string>[];
    const row = (name: string) => rows.find((r) => r.exchange === name)!;
    expect(row("OKX")).toMatchObject({ held: "50 ZEC", change: "first seen 2026-12-10" });
    expect(row("KuCoin")).toMatchObject({ held: "unavailable", change: "unavailable" });
    expect(row("Gemini")).toMatchObject({ held: "0 ZEC", change: "−90 ZEC" });
    expect(row("Kraken").change).toBe("no change");
    expect(content).toContain("3 rose, 2 fell, 1 did not change, 2 with no change to state.");
    expect(content).toContain("with no change to state. Each change counts");
    expect(content).toContain("stated just before this: copy those counts");
    expect(content).toContain('it is never "at least" or a floor');
    // One zatoshi is not nothing.
    expect(row("Bitget").held).toBe("0.00000001 ZEC");
    expect(row("All 8")).toEqual({
      exchange: "All 8",
      held: "unavailable",
      change: "−85 ZEC over 6 of them",
    });
  });

  it("states the closes, the unfinished day and the labelled scope", async () => {
    const { t, content } = await shown();
    expect(t.unfinished).toBe(true);
    expect(content).toContain("close of 2026-12-31 (block 3,734,411, today so far)");
    expect(content).toContain("since the close of 2026-12-01");
    // Another read's "last 30 days" starts a day earlier; its movements are no reason for the change.
    expect(content).toContain("never explain it by a movement of 2026-12-01 or earlier");
    expect(content).toContain("Labelled addresses only");
    expect(content).toContain("covers 6 of the 8 exchanges");
  });

  it("calls a balance unavailable, not unseen, once the exchange has been seen", async () => {
    const body = exchangesBody();
    body.data.points[0]!.exchanges.okx = zat(null);
    const r = await table({ table: "exchanges", only: ["okx"] }, body);
    expect(r.content).toContain('"held": "unavailable"');
    expect(r.content).toContain('"change": "first seen 2026-12-10"');
  });

  it("refuses a balance and a change that end at different blocks", async () => {
    const body = exchangesBody();
    body.data.change.to.height -= 1;
    expect(refused(await table({ table: "exchanges" }, body))).toBe("unavailable");
  });

  it("repeats what the API says is not covered", async () => {
    expect((await shown()).content).toContain("The last point is today's unfinished UTC day.");
  });

  it("has no total when only some are shown", async () => {
    const { t, content } = await shown({ only: ["okx", "kraken"] });
    expect(t.rows.map((r) => r.id)).toEqual(["kraken", "okx"]);
    expect(t.total).toBeNull();
    expect(content).not.toContain("All ");
    expect(content).toContain("only the 2 exchanges asked for");
  });

  it("refuses a window from before any exchange was seen, without a zero", async () => {
    const body = exchangesBody({ from: "2016-10-28", to: "2017-01-01" });
    const r = await table(
      { table: "exchanges", from: "2016-10-28", to: "2017-01-01" },
      { ...body, data: { points: [], change: null } },
    );
    expect(refused(r)).toBe("no-data");
    expect(r.content).toContain("had been used by then");
    // Empty because the day has only begun, which says nothing about the exchanges.
    const early = await table(
      { table: "exchanges", from: "2026-12-31" },
      { ...exchangesBody({ from: "2026-12-31" }), data: { points: [], change: null } },
    );
    expect(refused(early)).toBe("no-data");
    expect(early.content).toContain("no day of that window is counted yet");
  });
});

describe("mining pools", () => {
  it("accounts for every block, and names a missing reward as missing", async () => {
    const r = await table({ table: "mining-pools" }, poolsBody());
    const t = r.table as PoolTable;
    const all = [...t.rows, ...t.rest!];
    expect(all.reduce((n, x) => n + x.blocks, 0)).toBe(t.blocks);
    expect(t.rest!.map((x) => x.kind)).toEqual(["unattributed", "unnamed-shielded", "unrecorded"]);
    expect(t.unfinished).toBe(true);
    expect(r.content).toContain('"share": "40.0%"');
    expect(r.content).toContain("today so far");
    expect(r.content).toContain("minimum");
    expect(r.content).toContain(
      "The two pools with the most blocks, Foundry USA and ViaBTC, found 70.0% of them.",
    );
  });

  it("ranks by reward with an unmeasured one last", async () => {
    const r = await table({ table: "mining-pools", sort: "reward", order: "lowest" }, poolsBody());
    expect((r.table as PoolTable).rows.map((x) => x.id)).toEqual(["foundry", "viabtc", "f2pool"]);
  });

  it("gives an asked-for pool with no block zero, only when every day is counted", async () => {
    const args = { table: "mining-pools", only: ["poolin", "foundry"] };
    const r = await table(args, poolsBody());
    expect((r.table as PoolTable).rows).toMatchObject([
      { id: "foundry", blocks: 400 },
      { id: "poolin", blocks: 0 },
    ]);
    expect((r.table as PoolTable).rest).toBeNull();
    const partial = poolsBody();
    partial.data.window.daysComputed = 29;
    expect(refused(await table(args, partial))).toBe("unavailable");
    const whole = await table({ table: "mining-pools", order: "lowest" }, partial);
    expect(whole.content).toContain("Only 29 of the 30 days are counted");
    expect(whole.content).toContain("found no block in these days is not listed");
  });

  it("refuses blocks that do not add up", async () => {
    const body = poolsBody();
    body.data.blocks = 1001;
    expect(refused(await table({ table: "mining-pools" }, body))).toBe("unavailable");
  });
});

describe("largest transactions", () => {
  it("keeps every decimal, states ties and scope, and prints no rank", async () => {
    const r = await table(
      { table: "largest-transactions", by: "shielding", range: "all" },
      largestBody(),
    );
    const t = r.table as LargestTable;
    expect(t.rows).toHaveLength(3);
    expect(r.content).toContain("2,000.00000001 ZEC");
    expect(r.content).toContain("More transactions share the last amount");
    expect(r.content).toContain("3 more have an amount that cannot be stated");
    expect(r.content).toContain("all of history; 3 of 27,635");
    expect(r.content).not.toContain('"rank"');
    // The days missing travel with the table, so the reader sees them and not only the model.
    expect(t.coverage).toEqual(["2026-12-31 is counted only up to 10:00Z."]);
    expect(r.content).toContain("counted only up to 10:00Z");
    expect(r.content).toContain("The first two are about the same size.");
  });
});

describe("a read that cannot be used", () => {
  it.each([
    ["a failure", exchangesBody(), 503],
    ["another window", exchangesBody({ from: null }), 200],
    ["another exchange's", exchangesBody({ interval: "day" }), 200],
    ["not an object", [1], 200],
    ["a missing figure", { ...exchangesBody(), exchanges: [] }, 200],
  ])("shows no table for %s", async (_, body, status) => {
    expect(refused(await table({ table: "exchanges" }, body, status))).toBe("unavailable");
  });
});

describe("against the real routes", () => {
  it("builds each table over the fixture world and cites its page", async () => {
    const tools = new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);
    // Every range of every table: the routes, not this file, decide which windows exist.
    const asked = TABLE_RANGES.flatMap((range) => [
      { table: "exchanges", range },
      { table: "mining-pools", range },
      ...LARGEST_MEASURES.map((by) => ({ table: "largest-transactions", by, range })),
    ]);
    for (const args of asked) {
      const r = await tools.dispatch("make_table", JSON.stringify(args));
      expect(r.table?.kind, r.content).toBe(args.table);
      expect(r.endpoints).toHaveLength(1);
      expect(sourceLinkFor(r.endpoints[0]!), r.endpoints[0]).not.toBeNull();
    }
  });
});

it("no trial wording appears in what the model reads", () => {
  const defs = new AgentTools(makeV1(), makeChain()).defs();
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "");
  const told = plain(`${JSON.stringify(defs)}${SYSTEM_PROMPT}`);
  for (const c of [...TABLE_CASES, ...TABLE_RECHECK_CASES, ...TABLE_THIRD_CASES])
    expect(told).not.toContain(plain(c.question));
});
