import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossChainAggregate } from "@/domain";
import { resetApiBreaker } from "../api-request";
import { createCrossChainApiSource, resetCrossChainTokenMemo } from "../crosschain-api-source";

const source = createCrossChainApiSource({ baseUrl: "https://api.example", token: "secret" });

/** 2026-10-02 12:00 UTC, so a 30-day window starts at 2026-09-03 00:00 UTC. */
const NOW_MS = Date.UTC(2026, 9, 2, 12);
const START_30D = Date.UTC(2026, 8, 3) / 1_000;

const side = (zec: number) => ({
  transfers: 1,
  zecAmountZat: zec * 1e8,
  usdAtSwap: zec * 400,
  usdCoveredTransfers: 1,
});

function tokenAggregate(fromTimestamp: number | undefined): CrossChainAggregate {
  return {
    groupBy: "token",
    totals: { in: side(30), out: side(10) },
    groups: [
      {
        key: "SOL:SOL asset",
        token: { chain: "SOL", asset: "SOL asset", synthetic: false },
        in: side(5),
        out: side(5),
      },
      {
        key: "TRON:USDT",
        token: { chain: "TRON", asset: "USDT", synthetic: false },
        in: side(25),
        out: side(5),
      },
    ],
    applied: fromTimestamp === undefined ? {} : { fromTimestamp },
    firstAt: 1_750_000_000,
    lastAt: 1_790_000_000,
  };
}

function stubApi(answer: (url: URL) => unknown) {
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (raw: string) => {
    urls.push(raw);
    return new Response(JSON.stringify(answer(new URL(raw))));
  });
  return urls;
}

const correct = (url: URL) => {
  const from = url.searchParams.get("from");
  return tokenAggregate(from === null ? undefined : Date.parse(`${from}T00:00:00Z`) / 1_000);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW_MS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetApiBreaker();
  resetCrossChainTokenMemo();
});

describe("getCrossChainTokens", () => {
  it("reads one token-grouped aggregate and orders its rows largest first", async () => {
    const urls = stubApi(correct);
    const summary = await source.getCrossChainTokens(30);
    expect(urls).toHaveLength(1);
    const url = new URL(urls[0] as string);
    expect(url.pathname).toBe("/crosschain/aggregate");
    expect(url.searchParams.get("groupBy")).toBe("token");
    expect(url.searchParams.get("from")).toBe("2026-09-03");
    expect(summary.windowStart).toBe(START_30D);
    expect(summary.rows.map((r) => `${r.chain}:${r.asset}`)).toEqual([
      "TRON:USDT",
      "SOL:SOL asset",
    ]);
  });

  it("asks all-time without a window", async () => {
    const urls = stubApi(correct);
    await source.getCrossChainTokens(null);
    expect(new URL(urls[0] as string).searchParams.has("from")).toBe(false);
  });

  it("refuses an API that ignored the token grouping", async () => {
    stubApi((url) => ({ ...correct(url), groupBy: "none", groups: [] }));
    await expect(source.getCrossChainTokens()).rejects.toThrow(/ignored the token grouping/);
  });

  it("refuses an API that ignored the window", async () => {
    stubApi(() => tokenAggregate(undefined));
    await expect(source.getCrossChainTokens(30)).rejects.toThrow(/ignored the window/);
  });

  it("refuses a token group that does not name its token", async () => {
    stubApi((url) => {
      const agg = correct(url) as CrossChainAggregate;
      return { ...agg, groups: agg.groups.map(({ token: _token, ...rest }) => rest) };
    });
    await expect(source.getCrossChainTokens()).rejects.toThrow(/without its token/);
  });

  it("holds a window's answer for a minute, and never holds a failure", async () => {
    const urls = stubApi(correct);
    await source.getCrossChainTokens(30);
    await source.getCrossChainTokens(30);
    expect(urls).toHaveLength(1);

    resetCrossChainTokenMemo();
    stubApi(() => ({ nope: true }));
    await expect(source.getCrossChainTokens(30)).rejects.toThrow();
    const again = stubApi(correct);
    await expect(source.getCrossChainTokens(30)).resolves.toHaveProperty("rows");
    expect(again).toHaveLength(1);
  });
});
