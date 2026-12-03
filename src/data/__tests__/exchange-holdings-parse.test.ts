import { describe, expect, it } from "vitest";
import { holdingsQuery, parseExchangeAddressHoldings } from "../exchange-flows-source";

/**
 * Each labelled exchange address's holding, read from the public `/v1/labels/exchanges`: the
 * echoed question is checked clause by clause, an unknown exchange's row is left out and a
 * malformed one refused.
 */

const asked = { from: "2026-11-03", to: "2026-12-04" };

const row = (over: Record<string, unknown> = {}) => ({
  address: "t1HwLQtvGCNfdpGpPUmK6MURTaW8Ujf6hU8",
  exchange: "coinbase",
  balance: { zat: 5_000, zec: "0.00005" },
  change: null,
  ...over,
});

const body = (over: Record<string, unknown> = {}) => ({
  query: { ...asked, interval: "day", exchange: null, addresses: true },
  // The route's change starts at the close of the day BEFORE `from`.
  data: {
    change: {
      from: { day: "2026-11-02", height: 3_539_842 },
      to: { day: "2026-12-03", height: 3_638_181 },
    },
  },
  addresses: [row()],
  ...over,
});

describe("holdingsQuery", () => {
  it("asks for the 30 whole days before today and today itself", () => {
    expect(holdingsQuery(Date.UTC(2026, 11, 3, 23, 59) / 1000)).toEqual(asked);
  });
});

describe("parseExchangeAddressHoldings", () => {
  it("reads the change's own days and closing height, and keeps an unknown change unknown", () => {
    expect(parseExchangeAddressHoldings(body(), asked)).toEqual({
      fromDay: "2026-11-02",
      toDay: "2026-12-03",
      toHeight: 3_638_181,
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

  it.each([
    ["the addresses left out", { addresses: false }],
    ["one exchange", { exchange: "binance" }],
    ["another start", { from: "2026-11-04" }],
    ["another end", { to: "2026-12-05" }],
  ])("refuses an answer with %s", (_what, q) => {
    const reply = body({
      query: { ...asked, interval: "day", exchange: null, addresses: true, ...q },
    });
    expect(() => parseExchangeAddressHoldings(reply, asked)).toThrow(/different question/);
  });

  it("leaves out an exchange this build does not know yet, and refuses a malformed row", () => {
    const got = parseExchangeAddressHoldings(
      body({ addresses: [row(), row({ address: "t1new", exchange: "newexchange" })] }),
      asked,
    );
    expect(got?.rows.map((r) => r.address)).toEqual(["t1HwLQtvGCNfdpGpPUmK6MURTaW8Ujf6hU8"]);
    expect(() =>
      parseExchangeAddressHoldings(body({ addresses: [row({ balance: { zat: "5" } })] }), asked),
    ).toThrow(/not an amount/);
  });

  it("keeps an unknown balance unknown", () => {
    const got = parseExchangeAddressHoldings(body({ addresses: [row({ balance: null })] }), asked);
    expect(got?.rows[0]?.zat).toBeNull();
  });

  it("reads no change as no holdings, not an empty list", () => {
    expect(parseExchangeAddressHoldings(body({ data: { change: null } }), asked)).toBeNull();
  });
});
