import { describe, expect, it } from "vitest";
import { AgentTools } from "../tools";
import { FIXTURE_NOW_MS, makeChain, makeV1 } from "../testing/fixture-world";
import { withAddressRows, withLastReservePoint } from "../tools/enrich";

/**
 * `chain_activity` 'exchange-reserves': the public `/v1/labels/exchanges`, read in-process. The
 * answer a reader asks for ("how much does Binance hold, and how did it change this month") is
 * one call, with the change computed and the grouping stated.
 */
describe("chain_activity 'exchange-reserves'", () => {
  const tools = () => new AgentTools(makeV1(), makeChain(), () => FIXTURE_NOW_MS);

  it("answers one exchange's balance and its change over a window, per address too", async () => {
    const result = await tools().dispatch(
      "chain_activity",
      JSON.stringify({
        mode: "exchange-reserves",
        exchange: "binance",
        from: "2026-08-01",
        withAddresses: true,
      }),
    );
    expect(result.endpoints).toContain(
      "GET /v1/labels/exchanges?from=2026-08-01&interval=month&exchange=binance&addresses=true",
    );
    expect(result.content).toContain("LABELLED ADDRESSES");
    expect(result.content).toMatch(/"change": \{\s*"from": \{\s*"day": "2026-07-31"/);
    // Ungrouped: the newest point alone beside the change.
    expect(result.content.match(/"periodStart"/g)).toHaveLength(1);
    // Each of Binance's eleven addresses, and no other exchange's.
    expect(result.content.match(/"t[13][A-Za-z0-9]{33} \(binance\): /g)).toHaveLength(11);
    expect(result.content).toContain('"addressesListed": 11');
    expect(result.content).not.toContain('"coinbase"');
  });

  it("asks for no address rows unless the call wants them", async () => {
    const result = await tools().dispatch(
      "chain_activity",
      JSON.stringify({ mode: "exchange-reserves", lastDays: 30 }),
    );
    expect(result.endpoints).toHaveLength(1);
    expect(result.endpoints[0]).not.toContain("addresses=true");
    expect(result.content).not.toContain('"addressRows"');
  });

  it("lists addresses largest first, the unmeasured last and counted, with no index-keyed reason", () => {
    const zat = (z: number) => ({ zat: z, zec: String(z / 1e8) });
    const out = withAddressRows({
      addresses: [
        { address: "t1aaa", exchange: "kraken", balance: null, change: null },
        { address: "t1bbb", exchange: "binance", balance: zat(5e8), change: zat(-1e8) },
        { address: "t1ccc", exchange: "gemini", balance: zat(9e8), change: zat(2e8) },
      ],
      unknowns: { "addresses.0.balance": "unmeasured", "data.change": "nonexistent" },
    }) as Record<string, unknown>;
    expect(out.addressRows).toEqual([
      "t1ccc (gemini): 9.00 ZEC, +2.00 ZEC over the window",
      "t1bbb (binance): 5.00 ZEC, -1.00 ZEC over the window",
      "t1aaa (kraken): balance unmeasured, change unmeasured",
    ]);
    expect(out).toMatchObject({ addressesListed: 3, addressesUnmeasured: 1, addressesOmitted: 0 });
    expect(out.addresses).toBeUndefined();
    expect(out.unknowns).toEqual({ "data.change": "nonexistent" });
  });

  it("caps the address rows and counts the rest", () => {
    const zat = (z: number) => ({ zat: z, zec: "" });
    const out = withAddressRows({
      addresses: Array.from({ length: 100 }, (_, i) => ({
        address: `t1x${i}`,
        exchange: "binance",
        balance: zat(i * 1e8),
        change: zat(0),
      })),
    }) as { addressRows: string[]; addressesOmitted: number };
    expect(out.addressRows).toHaveLength(80);
    expect(out.addressRows[0]).toMatch(/^t1x99 /);
    expect(out.addressesOmitted).toBe(20);
  });

  it("refuses an exchange it does not know rather than answering for all of them", async () => {
    const result = await tools().dispatch(
      "chain_activity",
      JSON.stringify({ mode: "exchange-reserves", exchange: "bybit" }),
    );
    expect(result.content).toMatch(/exchange must be/);
    expect(result.endpoints).toEqual([]);
  });

  it("keeps each unknowns reason on the point it describes when only the newest is kept", () => {
    const out = withLastReservePoint({
      data: { points: [{ i: 0 }, { i: 1 }, { i: 2 }, { i: 3 }], change: null },
      unknowns: {
        "data.points.1.exchanges.kraken": "unmeasured",
        "data.points.3.exchanges.kraken": "unmeasured",
        "data.points.3.total": "unmeasured",
        "data.change": "nonexistent",
        "addresses.0.balance": "unmeasured",
      },
    }) as { data: { points: unknown[] }; unknowns: Record<string, string> };
    expect(out.data.points).toEqual([{ i: 3 }]);
    expect(out.unknowns).toEqual({
      "data.points.0.exchanges.kraken": "unmeasured",
      "data.points.0.total": "unmeasured",
      "data.change": "nonexistent",
      "addresses.0.balance": "unmeasured",
    });
  });
});
