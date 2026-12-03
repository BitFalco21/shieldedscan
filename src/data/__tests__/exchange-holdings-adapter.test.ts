import { afterEach, describe, expect, it, vi } from "vitest";
import { createChainApiSource } from "../chain-api-source";

/**
 * Each labelled exchange address's holding, read from the public `/v1/labels/exchanges`: the
 * query is echoed, and an answer to another question is refused.
 */

const config = { baseUrl: "https://api.example", token: "tkn" };

function reply(over: Record<string, unknown> = {}) {
  return vi.fn().mockImplementation((url: string) => {
    const q = new URL(url).searchParams;
    const body = {
      query: {
        from: q.get("from"),
        to: q.get("to"),
        interval: "day",
        exchange: null,
        addresses: true,
      },
      data: { change: { from: { day: "2026-11-03" }, to: { day: "2026-12-03" } } },
      addresses: [
        {
          address: "t1HwLQtvGCNfdpGpPUmK6MURTaW8Ujf6hU8",
          exchange: "coinbase",
          balance: { zat: 5_000, zec: "0.00005" },
          change: null,
        },
      ],
      ...over,
    };
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("getExchangeAddressHoldings", () => {
  it("asks for every address over 30 days and keeps an unknown change unknown", async () => {
    const fetchMock = reply();
    vi.stubGlobal("fetch", fetchMock);
    const got = await createChainApiSource(config).getExchangeAddressHoldings();
    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.pathname).toBe("/v1/labels/exchanges");
    expect(url.searchParams.get("addresses")).toBe("true");
    expect(url.searchParams.get("interval")).toBe("day");
    expect(got).toEqual({
      fromDay: "2026-11-03",
      toDay: "2026-12-03",
      rows: [
        {
          address: "t1HwLQtvGCNfdpGpPUmK6MURTaW8Ujf6hU8",
          exchange: "coinbase",
          zat: 5_000,
          changeZat: null,
        },
      ],
    });
  });

  it("refuses an answer that dropped the addresses or narrowed to one exchange", async () => {
    vi.stubGlobal(
      "fetch",
      reply({ query: { from: "x", to: "y", interval: "day", exchange: null, addresses: false } }),
    );
    await expect(createChainApiSource(config).getExchangeAddressHoldings()).rejects.toThrow(
      /different exchange holdings question/,
    );
  });

  it("refuses a row it cannot read", async () => {
    vi.stubGlobal(
      "fetch",
      reply({ addresses: [{ address: "t1x", exchange: "nowhere", balance: null, change: null }] }),
    );
    await expect(createChainApiSource(config).getExchangeAddressHoldings()).rejects.toThrow(
      /unrecognised exchange holdings row/,
    );
  });

  it("reads no change as no holdings, not an empty list", async () => {
    vi.stubGlobal("fetch", reply({ data: { change: null } }));
    expect(await createChainApiSource(config).getExchangeAddressHoldings()).toBeNull();
  });
});
