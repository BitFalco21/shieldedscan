import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type {
  ChainWindowAggregate,
  ChainWindowBucket,
  CrossChainAggregate,
  CrossChainGroupBy,
  CrossChainNarrowing,
} from "@/domain";
import { aggregateCrossChain, matchesCrossChainFilters } from "@/domain";
import type { DailyView, FlowRow, AnalyticsData, TransactionFlows } from "../v1/windowed/data";
import { exportLayer } from "../v1/export/layer";
import { coverage, money } from "../v1/windowed/map";
import { ANALYTICS_POOLS, zecTextToZat, zeroPoolCounts } from "../v1/windowed/params";
import { bucketStarts } from "../v1/windowed/buckets";
import { windowedAnalyticsRoutes } from "../v1/windowed/routes";

/**
 * The windowed analytics' contract at the HTTP boundary: strict parameters, the envelope and
 * coverage — against a stub `AnalyticsData`, so no database is needed. The SQL behind the stub is
 * the existing, separately-tested queries (`chain-window.test.ts`, the store's aggregate tests).
 */

// 2026-10-03 12:00 UTC. September is closed; October 3 is "today".
const NOW_MS = (Date.UTC(2026, 9, 3, 12) / 1000) * 1000;
const SEP_1 = Date.UTC(2026, 8, 1) / 1000;
const OCT_1 = Date.UTC(2026, 9, 1) / 1000;

function bucket(timestamp: number, over: Partial<ChainWindowBucket> = {}): ChainWindowBucket {
  return {
    timestamp,
    daysCovered: 1,
    transparentTxs: 100,
    mixedTxs: 50,
    shieldedTxs: 50,
    shieldingTxs: 30,
    unshieldingTxs: 19,
    indeterminateTxs: 1,
    blocks: 1150,
    shieldedZat: 0,
    unshieldedZat: 0,
    feeZat: 123_456_789,
    blocksCovered: 1150,
    avgDifficulty: null,
    avgBlockBytes: null,
    ...over,
  };
}

function windowAgg(over: Partial<ChainWindowAggregate> = {}): ChainWindowAggregate {
  return {
    totals: bucket(SEP_1),
    groups: [],
    groupBy: "none",
    applied: {},
    firstAt: SEP_1,
    lastAt: OCT_1 - 86_400,
    closingPools: null,
    poolTxCounts: {
      fromHeight: 3_467_591,
      toHeight: 3_501_995,
      sprout: 1,
      sapling: 2,
      orchard: 3,
      ironwood: 4,
      transparentOnly: 5,
      basis: "exact-blocks",
    },
    poolTxCountsUnavailable: null,
    poolMigrations: [],
    ...over,
  };
}

const emptyCross = (): CrossChainAggregate => ({
  groupBy: "none",
  totals: {
    in: { transfers: 2, zecAmountZat: 150_000_000, usdAtSwap: 1234.5, usdCoveredTransfers: 2 },
    out: { transfers: 0, zecAmountZat: 0, usdAtSwap: 0, usdCoveredTransfers: 0 },
  },
  groups: [],
  applied: {},
  firstAt: 0,
  lastAt: 0,
});

const NO_FLOWS: TransactionFlows = {
  firstDay: null,
  lastDay: null,
  coveredThroughHeight: null,
  rows: [],
};

function stub(over: Partial<AnalyticsData> = {}) {
  const calls: Record<string, unknown[][]> = {};
  const record = (name: string, args: unknown[]) => {
    (calls[name] ??= []).push(args);
  };
  const data: AnalyticsData = {
    tip: async () => ({ height: 3_505_000, timestamp: Math.floor(NOW_MS / 1000) - 60 }),
    heights: async (...a) => (record("heights", a), { lo: 3_467_591, hi: 3_501_995 }),
    window: async (...a) => (record("window", a), windowAgg()),
    poolTxByBucket: async () => new Map(),
    flows: async (...a) => (record("flows", a), []),
    transactionFlows: async (...a) => (record("transactionFlows", a), { ...NO_FLOWS }),
    migrations: async (...a) => (record("migrations", a), []),
    crosschain: async (f: CrossChainNarrowing, g: CrossChainGroupBy) => (
      record("crosschain", [f, g]),
      emptyCross()
    ),
    dailyThrough: async (v: DailyView) => (record("dailyThrough", [v]), OCT_1 + 86_400),
    currencies: () => ["usd", "eur", "btc"],
    ...over,
  };
  const app = windowedAnalyticsRoutes({ data, now: () => NOW_MS });
  const get = (path: string) => app.request(path);
  return { app, get, calls, data };
}

const SEPT = "from=2026-09-01&to=2026-10-01";

describe("parameters are strict", () => {
  const cases: [string, RegExp][] = [
    [`/v1/analytics/activity?${SEPT}&bogus=1`, /unknown parameter: bogus/],
    ["/v1/analytics/activity?to=2026-10-01", /from is required/],
    ["/v1/analytics/activity?from=2026-10-01&to=2026-09-01", /later day/],
    ["/v1/analytics/activity?from=2026-02-31&to=2026-03-02", /from is required/],
    ["/v1/analytics/activity?from=2025-01-01&to=2026-06-01&interval=day", /at most 366 days/],
    [
      "/v1/analytics/activity?from=1926-12-31&to=2026-12-02&interval=month",
      /at most 1200 months per request \(this window is 1201\)/,
    ],
    ["/v1/analytics/shielding-flow?from=0001-01-01&to=9999-12-31&interval=month", /1200 months/],
    [
      "/v1/analytics/migrations?from=0001-01-01&to=9999-12-31&interval=month&source=orchard",
      /1200 months/,
    ],
    [`/v1/analytics/activity?${SEPT}&interval=week`, /interval must be one of/],
    [`/v1/analytics/shielding-flow?${SEPT}&pool=orchard,ironwod`, /unknown pool: ironwod/],
    [`/v1/analytics/migrations?${SEPT}&interval=day`, /needs source or destination/],
    [`/v1/analytics/migrations?${SEPT}&currency=xyz`, /currency must be one of/],
    [`/v1/crosschain/aggregate?${SEPT}&groupBy=asset`, /groupBy must be one of/],
    [`/v1/crosschain/aggregate?${SEPT}&minZec=-5`, /positive decimal/],
    [`/v1/crosschain/aggregate?${SEPT}&minZec=1.123456789`, /8 decimal places/],
  ];
  it.each(cases)("%s → 400", async (path, message) => {
    const { get } = stub();
    const res = await get(path);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(message);
  });

  it("answers a month window right up to the cap, one bucket per month", async () => {
    const { get } = stub();
    const res = await get(
      "/v1/analytics/shielding-flow?from=1927-01-31&to=2027-01-01&interval=month",
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.buckets).toHaveLength(1200);
  });

  it("answers everything since 1970 by month", async () => {
    const { get } = stub();
    const res = await get(
      "/v1/analytics/shielding-flow?from=1970-01-01&to=2027-01-01&interval=month",
    );
    expect(res.status).toBe(200);
  });

  it("refuses a non-usd currency by name while rates are still loading", async () => {
    const { get } = stub({ currencies: () => ["usd"] });
    const res = await get(`/v1/analytics/migrations?${SEPT}&currency=eur`);
    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toMatch(/still loading/);
  });
});

describe("the envelope", () => {
  it("echoes the query, states the window with heights, and marks a closed window complete", async () => {
    const { get } = stub();
    const body = await (await get(`/v1/analytics/activity?${SEPT}`)).json();
    expect(body.query).toEqual({
      from: "2026-09-01",
      to: "2026-10-01",
      interval: "none",
      minZec: null,
      minFiat: null,
      currency: "usd",
    });
    expect(body.window).toEqual({
      from: "2026-09-01",
      to: "2026-10-01",
      toExclusive: true,
      fromTimestamp: SEP_1,
      toTimestamp: OCT_1,
      fromHeight: 3_467_591,
      toHeight: 3_501_995,
    });
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
    expect(body.indexed.height).toBe(3_505_000);
    expect(body.source.url).toBe("https://shieldedscan.xyz/analytics");
  });

  it("states every ZEC amount as integer zatoshi and an exact decimal string", async () => {
    const { get } = stub();
    const body = await (await get(`/v1/analytics/activity?${SEPT}`)).json();
    expect(body.data.totals.fees).toEqual({
      feeZat: 123_456_789,
      feeZec: "1.23456789",
      blocksCovered: 1150,
      blocks: 1150,
    });
    expect(body.data.totals.transactions.total).toBe(200);
    expect(body.data.totals.fullyShieldedShare).toEqual({
      pct: 25,
      numerator: 50,
      denominator: 200,
    });
  });

  it("marks a window that includes today partial, and says why", async () => {
    const { get } = stub();
    const body = await (await get("/v1/analytics/activity?from=2026-10-01&to=2026-10-04")).json();
    expect(body.coverage.status).toBe("partial");
    expect(body.coverage.notes.join(" ")).toMatch(/includes today/);
  });

  it("marks fees a floor when some blocks have no derivable fee total", async () => {
    const { get } = stub({
      window: async () => windowAgg({ totals: bucket(SEP_1, { blocksCovered: 1000 }) }),
    });
    const body = await (await get(`/v1/analytics/activity?${SEPT}`)).json();
    expect(body.coverage.status).toBe("floor");
    expect(body.coverage.notes[0]).toMatch(/1000 of 1150 blocks/);
  });

  it("publishes transparentOnly as unmeasured — never zero — above the exact-count range", async () => {
    const { get } = stub({
      window: async () =>
        windowAgg({
          poolTxCounts: {
            fromHeight: 1,
            toHeight: 2,
            sprout: 1,
            sapling: 1,
            orchard: 1,
            ironwood: 1,
            transparentOnly: null,
            basis: "whole-days",
          },
        }),
    });
    const body = await (await get(`/v1/analytics/activity?${SEPT}`)).json();
    expect(body.data.totals.transactions.byPool.transparentOnly).toBeNull();
    expect(body.unknowns["data.totals.transactions.byPool.transparentOnly"]).toBe("unmeasured");
  });

  it("publishes per-pool counts as unmeasured — never zero — when no day totals cover the window", async () => {
    const { get } = stub({
      window: async () =>
        windowAgg({ poolTxCounts: null, poolTxCountsUnavailable: "window-too-wide" }),
    });
    const body = await (await get(`/v1/analytics/activity?${SEPT}`)).json();
    for (const pool of ANALYTICS_POOLS) {
      expect(body.data.totals.transactions.byPool[pool]).toBeNull();
      expect(body.unknowns[`data.totals.transactions.byPool.${pool}`]).toBe("unmeasured");
    }
  });

  it("counts a window holding no block as a measured zero", async () => {
    const { get } = stub({
      window: async () => windowAgg({ poolTxCounts: null, poolTxCountsUnavailable: "no-blocks" }),
    });
    const body = await (await get(`/v1/analytics/activity?${SEPT}`)).json();
    expect(body.data.totals.transactions.byPool).toEqual({
      ...zeroPoolCounts(),
      transparentOnly: 0,
    });
    expect(body.unknowns).toEqual({});
  });

  it("leaves a bucket past the last counted day unmeasured, and a pool absent before it at zero", async () => {
    const [SEP_1_, SEP_2, SEP_3] = [SEP_1, SEP_1 + 86_400, SEP_1 + 2 * 86_400];
    const { get } = stub({
      window: async () =>
        windowAgg({ groupBy: "day", groups: [bucket(SEP_1_), bucket(SEP_2), bucket(SEP_3)] }),
      poolTxByBucket: async () => new Map([[SEP_1_, { ...zeroPoolCounts(), orchard: 7 }]]),
      dailyThrough: async () => SEP_2,
    });
    const body = await (
      await get("/v1/analytics/activity?from=2026-09-01&to=2026-09-04&interval=day")
    ).json();
    const byPool = body.data.buckets.map(
      (b: { transactions: { byPool: unknown } }) => b.transactions.byPool,
    );
    expect(byPool[0]).toEqual({ ...zeroPoolCounts(), orchard: 7 });
    expect(byPool[1]).toEqual(zeroPoolCounts());
    expect(byPool[2]).toEqual({ sprout: null, sapling: null, orchard: null, ironwood: null });
    expect(Object.keys(body.unknowns).sort()).toEqual(
      ANALYTICS_POOLS.map((p) => `data.buckets.2.transactions.byPool.${p}`).sort(),
    );
  });

  it("lets the oldest answers go once many large ones are held", async () => {
    const { get, calls } = stub();
    const day = (i: number) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
    // Each a year of daily buckets, each a different window.
    const path = (i: number) =>
      `/v1/analytics/shielding-flow?from=${day(i)}&to=${day(i + 366)}&interval=day`;
    for (let i = 0; i < 120; i += 1) expect((await get(path(i))).status).toBe(200);
    expect(calls.flows).toHaveLength(120);
    await get(path(119));
    expect(calls.flows, "a recent answer is still held").toHaveLength(120);
    await get(path(0));
    expect(calls.flows, "the oldest is not").toHaveLength(121);
  }, 30_000);

  it("caches a closed window: a repeat costs no second read", async () => {
    const { get, calls } = stub();
    await get(`/v1/analytics/activity?${SEPT}`);
    await get(`/v1/analytics/activity?to=2026-10-01&from=2026-09-01`);
    expect(calls.window).toHaveLength(1);
  });
});

describe("shielding flow", () => {
  const row = (bucketTs: number, pool: FlowRow["pool"], over: Partial<FlowRow> = {}): FlowRow => ({
    bucketTs,
    pool,
    shieldedTxs: 0,
    shieldedZat: 0,
    unshieldedTxs: 0,
    unshieldedZat: 0,
    coinbaseTxs: 0,
    coinbaseZat: 0,
    hubTxs: 0,
    hubZat: 0,
    ...over,
  });

  it("gives every day a bucket, every asked pool a measured zero, and the unattributed row apart", async () => {
    const day1 = SEP_1;
    const { get } = stub({
      flows: async () => [
        row(day1, "ironwood", {
          shieldedTxs: 3,
          shieldedZat: 300_000_000,
          unshieldedTxs: 1,
          unshieldedZat: 100_000_000,
        }),
        row(day1, "hub", { hubTxs: 2, hubZat: 50 }),
      ],
    });
    const body = await (
      await get(
        "/v1/analytics/shielding-flow?from=2026-09-01&to=2026-09-03&interval=day&pool=orchard,ironwood",
      )
    ).json();
    expect(body.data.buckets.map((b: { periodStart: string }) => b.periodStart)).toEqual([
      "2026-09-01",
      "2026-09-02",
    ]);
    const first = body.data.buckets[0];
    expect(first.pools.ironwood.netZec).toBe("2.00000000");
    expect(first.pools.orchard.shielded.txs).toBe(0);
    expect(first.pools.sapling).toBeUndefined();
    expect(first.unattributed).toEqual({ txs: 2, magnitudeZat: 50, magnitudeZec: "0.00000050" });
    expect(body.data.totals.pools.ironwood.shielded.txs).toBe(3);
  });
});

describe("migrations", () => {
  it("lists every day, with an empty cell list where nothing migrated", async () => {
    const { get } = stub({
      migrations: async (_f, _t, interval) =>
        interval === "none"
          ? [
              {
                bucketTs: null,
                source: "orchard",
                destination: "ironwood",
                txCount: 2,
                amountZat: 5,
                pricedTxCount: 2,
                value: 1.5,
              },
            ]
          : [
              {
                bucketTs: SEP_1,
                source: "orchard",
                destination: "ironwood",
                txCount: 2,
                amountZat: 5,
                pricedTxCount: 2,
                value: 1.5,
              },
            ],
    });
    const body = await (
      await get(
        "/v1/analytics/migrations?from=2026-09-01&to=2026-09-04&interval=day&destination=ironwood&currency=eur",
      )
    ).json();
    expect(body.data.buckets).toHaveLength(3);
    expect(body.data.buckets[1]).toEqual({ periodStart: "2026-09-02", cells: [] });
    expect(body.data.totals[0].value).toEqual({ currency: "eur", amount: "1.50", pricedTxs: 2 });
  });
});

describe("cross-chain", () => {
  it("maps protocol to the store's axis, and is always a floor", async () => {
    const { get, calls } = stub();
    const body = await (
      await get(`/v1/crosschain/aggregate?${SEPT}&groupBy=protocol&chain=eth,btc&minZec=1.5`)
    ).json();
    const [filters, groupBy] = calls.crosschain?.[0] as [CrossChainNarrowing, CrossChainGroupBy];
    expect(filters.counterpartChains).toEqual(["BTC", "ETH"]);
    expect(filters.minZecZat).toBe(150_000_000);
    expect(groupBy).toBe("venue");
    expect(body.coverage.status).toBe("floor");
    expect(body.data.totals.in).toEqual({
      transfers: 2,
      amountZat: 150_000_000,
      amountZec: "1.50000000",
      usdAtSwap: "1234.50",
      usdPricedTransfers: 2,
    });
  });

  it("names each token, and a token named only by contract as an unmeasured asset", async () => {
    const side = {
      transfers: 1,
      zecAmountZat: 100_000_000,
      usdAtSwap: 400,
      usdCoveredTransfers: 1,
    };
    const none = { transfers: 0, zecAmountZat: 0, usdAtSwap: 0, usdCoveredTransfers: 0 };
    const { get, calls } = stub({
      crosschain: async (f: CrossChainNarrowing, g: CrossChainGroupBy) => {
        calls.crosschain = [[f, g]];
        return {
          ...emptyCross(),
          groupBy: "token",
          firstAt: SEP_1 + 600,
          lastAt: OCT_1 - 600,
          groups: [
            {
              key: "TRON:USDT",
              token: { chain: "TRON", asset: "USDT", synthetic: false },
              in: side,
              out: none,
            },
            {
              key: "SOL:SOL asset",
              token: { chain: "SOL", asset: "SOL asset", synthetic: false },
              in: side,
              out: none,
            },
            {
              key: "MAYA:ZEC:wrapped",
              token: { chain: "MAYA", asset: "ZEC", synthetic: true },
              in: none,
              out: side,
            },
          ],
        };
      },
    });
    const body = await (await get(`/v1/crosschain/aggregate?${SEPT}&groupBy=token`)).json();
    expect((calls.crosschain?.[0] as [unknown, CrossChainGroupBy])[1]).toBe("token");
    expect(body.query.groupBy).toBe("token");
    expect(body.data.groups.map((g: { token: unknown }) => g.token)).toEqual([
      { chain: "TRON", asset: "USDT", wrapped: false, kind: "stable" },
      // Never "SOL": a token on Solana is not Solana's coin.
      { chain: "SOL", asset: null, wrapped: false, kind: "unidentified" },
      { chain: "MAYA", asset: "ZEC", wrapped: true, kind: "token" },
    ]);
    expect(body.unknowns).toEqual({ "data.groups.1.token.asset": "unmeasured" });
    // The placeholder never travels, not even in the key.
    expect(body.data.groups.map((g: { key: string }) => g.key)).toEqual([
      "TRON:USDT",
      "SOL:unidentified",
      "MAYA:ZEC:wrapped",
    ]);
    expect(body.source.url).toMatch(/\/cross-chain\/tokens$/);
  });

  it("keeps a token's unknown on its own row through sort and top", async () => {
    const side = (transfers: number) => ({
      transfers,
      zecAmountZat: transfers * 100_000_000,
      usdAtSwap: 400,
      usdCoveredTransfers: transfers,
    });
    const { get } = stub({
      crosschain: async () => ({
        ...emptyCross(),
        groupBy: "token",
        firstAt: SEP_1 + 600,
        lastAt: OCT_1 - 600,
        groups: [
          {
            key: "TRON:USDT",
            token: { chain: "TRON", asset: "USDT", synthetic: false },
            in: side(2),
            out: side(0),
          },
          {
            key: "SOL:SOL asset",
            token: { chain: "SOL", asset: "SOL asset", synthetic: false },
            in: side(5),
            out: side(0),
          },
          {
            key: "BTC:BTC",
            token: { chain: "BTC", asset: "BTC", synthetic: false },
            in: side(1),
            out: side(0),
          },
        ],
      }),
    });
    const sorted = await (
      await get(`/v1/crosschain/aggregate?${SEPT}&groupBy=token&sort=in.transfers`)
    ).json();
    expect(sorted.data.groups[0].key).toBe("SOL:unidentified");
    expect(sorted.unknowns).toEqual({ "data.groups.0.token.asset": "unmeasured" });

    const lowest = await (
      await get(`/v1/crosschain/aggregate?${SEPT}&groupBy=token&sort=in.transfers&order=asc&top=1`)
    ).json();
    expect(lowest.data.groups.map((g: { key: string }) => g.key)).toEqual(["BTC:BTC"]);
    expect(lowest.unknowns["data.groups.0.token.asset"]).toBeUndefined();
  });

  it("states the first and last transfer counted, and null with a reason when none matched", async () => {
    const counted = stub({
      crosschain: async () => ({ ...emptyCross(), firstAt: SEP_1 + 600, lastAt: OCT_1 - 600 }),
    });
    const body = await (await counted.get(`/v1/crosschain/aggregate?${SEPT}`)).json();
    expect([body.data.firstAt, body.data.lastAt]).toEqual([SEP_1 + 600, OCT_1 - 600]);
    expect(body.unknowns).toEqual({});

    const none = await (await stub().get(`/v1/crosschain/aggregate?${SEPT}`)).json();
    expect([none.data.firstAt, none.data.lastAt]).toEqual([null, null]);
    expect(none.unknowns).toEqual({ "data.firstAt": "nonexistent", "data.lastAt": "nonexistent" });
  });

  it("totals count completed transfers only, while a list's filter keeps every status", () => {
    const t = (status: string, zecAmountZat: number) =>
      ({
        status,
        timestamp: 1,
        protocol: "maya",
        direction: "in",
        counterpartChain: "BTC",
        zecAmountZat,
        usdValueAtSwap: null,
      }) as never;
    const rows = [t("completed", 1), t("pending", 10), t("refunded", 100)];
    expect(rows.every((r) => matchesCrossChainFilters(r, {}))).toBe(true);
    expect(aggregateCrossChain(rows, {}, "none").totals.in).toMatchObject({
      transfers: 1,
      zecAmountZat: 1,
    });
  });
});

describe("pure helpers", () => {
  it("lists the pools oldest first, each counted from zero", () => {
    expect(ANALYTICS_POOLS).toEqual(["sprout", "sapling", "orchard", "ironwood"]);
    expect(JSON.stringify(zeroPoolCounts())).toBe(
      JSON.stringify({ sprout: 0, sapling: 0, orchard: 0, ironwood: 0 }),
    );
  });

  it("converts a ZEC decimal to zatoshi without a float multiplication", () => {
    expect(zecTextToZat("0.1")).toBe(10_000_000);
    expect(zecTextToZat("5000")).toBe(500_000_000_000);
    expect(zecTextToZat("0.00000001")).toBe(1);
  });

  it("gives fiat cents and BTC satoshi precision", () => {
    expect(money(1234.5, "usd")).toBe("1234.50");
    expect(money(0.0123456789, "btc")).toBe("0.01234568");
  });

  it("lists month buckets from the window's own month, mid-month start included", () => {
    const w = {
      from: "2026-07-15",
      to: "2026-10-01",
      fromTimestamp: Date.UTC(2026, 6, 15) / 1000,
      toTimestamp: OCT_1,
    };
    expect(
      bucketStarts(w, "month").map((t) => new Date(t * 1000).toISOString().slice(0, 7)),
    ).toEqual(["2026-07", "2026-08", "2026-09"]);
  });

  it("reports daily totals that have not reached the window's last day as partial", () => {
    const c = coverage({
      toTimestamp: OCT_1,
      nowSeconds: OCT_1 + 3600,
      dailyThrough: OCT_1 - 86_400,
      floorNotes: [],
    });
    expect(c.status).toBe("partial");
    expect(c.notes[0]).toMatch(/run through 2026-09-30/);
  });
});

describe("shielding flow by transaction", () => {
  const PATH = "/v1/analytics/shielding-flow";
  const day = (n: number) => SEP_1 + n * 86_400;
  const flows = (over: Partial<TransactionFlows> = {}): TransactionFlows => ({
    firstDay: day(0),
    lastDay: OCT_1 + 86_400,
    coveredThroughHeight: 3_469_890,
    rows: [
      { bucketTs: day(0), days: 1, shieldedZat: 500_000_000, unshieldedZat: 300_000_000 },
      { bucketTs: day(1), days: 1, shieldedZat: 0, unshieldedZat: 10_000 },
    ],
    ...over,
  });

  it("answers exactly as before when no basis is asked for", async () => {
    const { get, calls } = stub();
    const plain = await (await get(`${PATH}?${SEPT}`)).text();
    const named = await (await get(`${PATH}?${SEPT}&basis=pool`)).text();
    expect(named).toBe(plain);
    expect(plain).not.toContain("basis");
    expect(Object.keys(JSON.parse(plain).data.totals)).toEqual(["pools", "unattributed"]);
    expect(calls.transactionFlows).toBeUndefined();
  });

  it("gives gross totals of each direction, their net, and what one transaction counts as", async () => {
    const { get, calls } = stub({ transactionFlows: async () => flows() });
    const body = await (
      await get(`${PATH}?from=2026-09-01&to=2026-09-03&interval=day&basis=transaction`)
    ).json();
    expect(body.query).toEqual({
      from: "2026-09-01",
      to: "2026-09-03",
      interval: "day",
      basis: "transaction",
    });
    expect(body.data.totals).toEqual({
      daysCounted: 2,
      shielded: { amountZat: 500_000_000, amountZec: "5.00000000" },
      unshielded: { amountZat: 300_010_000, amountZec: "3.00010000" },
      netZat: 199_990_000,
      netZec: "1.99990000",
    });
    expect(body.data.buckets[1]).toMatchObject({
      periodStart: "2026-09-02",
      shielded: { amountZat: 0 },
      netZat: -10_000,
    });
    expect(body.basis).toMatch(/fee.*counts as unshielded/);
    expect(body.coverage).toEqual({ status: "complete", notes: [] });
    // Coverage is judged by the days that same read counted, never by a second one.
    expect(calls.dailyThrough).toBeUndefined();
    expect(body.data.coveredThroughHeight).toBe(3_469_890);
  });

  it("refuses a pool with this basis, and a basis it does not know", async () => {
    const { get } = stub();
    const pool = await get(`${PATH}?${SEPT}&basis=transaction&pool=orchard`);
    expect(pool.status).toBe(400);
    expect((await pool.json()).error.message).toMatch(/pool.*basis=transaction/);
    const typo = await get(`${PATH}?${SEPT}&basis=tx`);
    expect(typo.status).toBe(400);
    expect((await typo.json()).error.message).toMatch(/basis must be one of pool, transaction/);
  });

  it("does not keep an answer with a day missing for the hours a whole one is kept", async () => {
    let clock = NOW_MS;
    let reads = 0;
    let held = flows({ rows: [flows().rows[0]!] });
    const { data } = stub({ transactionFlows: async () => ((reads += 1), held) });
    const app = windowedAnalyticsRoutes({ data, now: () => clock });
    const path = `${PATH}?from=2026-09-01&to=2026-09-03&basis=transaction`;
    const first = await (await app.request(path)).json();
    expect(first.coverage.status).toBe("floor");
    held = flows();
    clock += 61_000;
    expect((await (await app.request(path)).json()).coverage.status).toBe("complete");
    clock += 3_600_000;
    await app.request(path);
    expect(reads).toBe(2);
  });

  it("is null over days nobody counted, never zero", async () => {
    const { get } = stub({
      transactionFlows: async () => flows({ coveredThroughHeight: null, rows: [] }),
    });
    const body = await (await get(`${PATH}?${SEPT}&basis=transaction`)).json();
    expect(body.data.totals).toEqual({
      daysCounted: 0,
      shielded: null,
      unshielded: null,
      netZat: null,
      netZec: null,
    });
    expect(body.unknowns).toEqual({
      "data.coveredThroughHeight": "unmeasured",
      "data.totals.shielded": "unmeasured",
      "data.totals.unshielded": "unmeasured",
      "data.totals.netZat": "unmeasured",
      "data.totals.netZec": "unmeasured",
    });
  });

  it("refuses a sum no JSON number holds exactly, and keeps the periods that are exact", async () => {
    const big = 6_000_000_000_000_000;
    const { get } = stub({
      transactionFlows: async () =>
        flows({
          rows: [
            { bucketTs: day(0), days: 1, shieldedZat: big, unshieldedZat: 1 },
            { bucketTs: day(1), days: 1, shieldedZat: big, unshieldedZat: 2 },
            { bucketTs: day(2), days: 1, shieldedZat: null, unshieldedZat: 3 },
          ],
        }),
    });
    const { data, unknowns } = await (
      await get(`${PATH}?from=2026-09-01&to=2026-09-04&interval=day&basis=transaction`)
    ).json();
    expect(data.totals).toMatchObject({
      daysCounted: 3,
      shielded: null,
      unshielded: { amountZat: 6 },
      netZat: null,
      netZec: null,
    });
    expect(data.buckets[0].shielded.amountZat).toBe(big);
    expect(data.buckets[2]).toMatchObject({ shielded: null, unshielded: { amountZat: 3 } });
    for (const at of ["totals", "buckets.2"])
      for (const field of ["shielded", "netZat", "netZec"])
        expect(unknowns[`data.${at}.${field}`]).toBe("omitted");
    expect(Object.keys(unknowns)).toHaveLength(6);
  });

  describe("as a file", () => {
    it("says how far its rows go, not where the chain is now", async () => {
      const { data } = stub({ transactionFlows: async () => flows() });
      const app = new Hono();
      app.use("*", exportLayer());
      app.route("/", windowedAnalyticsRoutes({ data, now: () => NOW_MS }));
      const res = await app.request(
        `${PATH}?from=2026-09-01&to=2026-09-03&basis=transaction&format=csv`,
      );
      expect(res.headers.get("x-data-height")).toBe("3469890");
      expect(res.headers.get("x-data-through")).toBeNull();
    });

    const csv = async (query: string, transactionFlows: AnalyticsData["transactionFlows"]) => {
      const { data } = stub({ transactionFlows });
      const app = new Hono();
      app.use("*", exportLayer());
      app.route("/", windowedAnalyticsRoutes({ data, now: () => NOW_MS }));
      const res = await app.request(`${PATH}?${query}&basis=transaction&format=csv`);
      expect(res.status).toBe(200);
      return (await res.text()).trimEnd().split("\r\n");
    };
    const HEADER = "period_start,days_counted,shielded_zat,unshielded_zat,net_zat";

    it("has a row per period, and an uncounted one is empty", async () => {
      expect(await csv("from=2026-09-01&to=2026-09-04&interval=day", async () => flows())).toEqual([
        HEADER,
        "2026-09-01,1,500000000,300000000,200000000",
        "2026-09-02,1,0,10000,-10000",
        "2026-09-03,0,,,",
      ]);
    });

    it("has the totals as its one row without an interval", async () => {
      expect(await csv("from=2026-09-01&to=2026-09-03", async () => flows())).toEqual([
        HEADER,
        "2026-09-01,2,500000000,300010000,199990000",
      ]);
    });
  });
});
