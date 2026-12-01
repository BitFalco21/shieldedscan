import { describe, expect, it } from "vitest";
import {
  type CrossChainTokenRow,
  type CrossChainTransfer,
  aggregateCrossChain,
  buildTokenSummary,
  groupTokenRows,
  nativeCoinPlaceholder,
  tokenGroupKey,
  tokenKind,
  tokenKindTotals,
} from "@/domain";

const ZEC = 100_000_000;

function transfer(over: Partial<CrossChainTransfer>): CrossChainTransfer {
  return {
    id: over.id ?? `t-${Math.random()}`,
    direction: "in",
    protocol: "near-intents",
    counterpartChain: "ETH",
    counterpartAsset: "USDC",
    counterpartAmount: 1,
    counterpartIsSynthetic: false,
    counterpartTxHash: null,
    counterpartAddress: null,
    zcashTxid: null,
    zcashAddress: null,
    zecAmountZat: ZEC,
    usdValueAtSwap: 400,
    counterpartUsdAtSwap: null,
    venueDepositAddress: null,
    status: "completed",
    timestamp: 1_790_000_000,
    ...over,
  };
}

const side = (zec: number) => ({
  transfers: 1,
  zecAmountZat: zec * ZEC,
  usdAtSwap: zec * 400,
  usdCoveredTransfers: 1,
});
const none = { transfers: 0, zecAmountZat: 0, usdAtSwap: 0, usdCoveredTransfers: 0 };

function row(chain: string, asset: string, inZec: number, outZec = 0, synthetic = false) {
  return {
    chain,
    asset,
    synthetic,
    in: inZec > 0 ? side(inZec) : none,
    out: outZec > 0 ? side(outZec) : none,
  } satisfies CrossChainTokenRow;
}

describe("tokenKind", () => {
  it("tells a chain's own coin from the same ticker bridged elsewhere", () => {
    expect(tokenKind({ chain: "ETH", asset: "ETH", synthetic: false })).toBe("native");
    expect(tokenKind({ chain: "BASE", asset: "ETH", synthetic: false })).toBe("native");
    expect(tokenKind({ chain: "BSC", asset: "ETH", synthetic: false })).toBe("token");
    expect(tokenKind({ chain: "TRON", asset: "TRX", synthetic: false })).toBe("native");
  });

  it("names stablecoins whatever their case, and placeholders unidentified", () => {
    expect(tokenKind({ chain: "TRON", asset: "USDT", synthetic: false })).toBe("stable");
    expect(tokenKind({ chain: "HOOD", asset: "USDe", synthetic: false })).toBe("stable");
    expect(tokenKind({ chain: "SOL", asset: "SOL asset", synthetic: false })).toBe("unidentified");
  });

  it("keeps a native coin with no known ticker native, and a wrapped claim a token", () => {
    expect(tokenKind({ chain: "X", asset: nativeCoinPlaceholder("X"), synthetic: false })).toBe(
      "native",
    );
    expect(tokenKind({ chain: "MAYA", asset: "ZEC", synthetic: true })).toBe("token");
  });
});

describe("the token grouping", () => {
  it("splits a wrapped claim from the asset it wraps", () => {
    const agg = aggregateCrossChain(
      [
        transfer({
          counterpartChain: "MAYA",
          counterpartAsset: "ZEC",
          counterpartIsSynthetic: true,
        }),
        transfer({ counterpartChain: "ETH", counterpartAsset: "USDC" }),
        transfer({ counterpartChain: "ETH", counterpartAsset: "USDC", direction: "out" }),
      ],
      {},
      "token",
    );
    expect(agg.groups.map((g) => g.key).sort()).toEqual(["ETH:USDC", "MAYA:ZEC:wrapped"]);
    const usdc = agg.groups.find((g) => g.key === "ETH:USDC");
    expect(usdc?.token).toEqual({ chain: "ETH", asset: "USDC", synthetic: false });
    expect(usdc?.in.transfers).toBe(1);
    expect(usdc?.out.transfers).toBe(1);
    expect(tokenGroupKey({ chain: "MAYA", asset: "ZEC", synthetic: true })).toBe(
      "MAYA:ZEC:wrapped",
    );
  });

  it("counts completed swaps only and leaves settlement legs out", () => {
    const summary = buildTokenSummary(
      [
        transfer({ counterpartAsset: "USDC" }),
        transfer({ counterpartAsset: "USDC", status: "pending" }),
        transfer({ counterpartChain: "MAYA", counterpartAsset: "CACAO" }),
      ],
      null,
      1_790_000_000,
    );
    expect(summary.rows).toHaveLength(1);
    expect(summary.rows[0]?.in.transfers).toBe(1);
  });

  it("windows from the UTC midnight that makes N days, today included", () => {
    const now = 1_790_000_000;
    const summary = buildTokenSummary(
      [transfer({ timestamp: now - 10 * 86_400 }), transfer({ timestamp: now - 100 })],
      7,
      now,
    );
    expect(summary.rows[0]?.in.transfers).toBe(1);
    expect(summary.windowStart).not.toBeNull();
  });
});

describe("groupTokenRows", () => {
  const rows = [
    row("TRON", "USDT", 10, 20),
    row("ETH", "USDT", 5, 30),
    row("SOL", "SOL asset", 8),
    row("NEAR", "NEAR asset", 4),
    row("MAYA", "ZEC", 1, 0, true),
    row("ETH", "ETH", 50),
    row("BSC", "ETH", 1),
  ];
  const groups = groupTokenRows(rows);

  it("joins a ticker across chains, largest chain first, with both sides summed", () => {
    const usdt = groups.find((g) => g.id === "USDT");
    expect(usdt?.chains.map((c) => c.chain)).toEqual(["ETH", "TRON"]);
    expect(usdt?.in.zecAmountZat).toBe(15 * ZEC);
    expect(usdt?.out.zecAmountZat).toBe(50 * ZEC);
    expect(usdt?.kind).toBe("stable");
  });

  it("puts every unnamed contract in one unidentified bucket, chains kept apart", () => {
    const unid = groups.find((g) => g.id === "unidentified");
    expect(unid?.ticker).toBeNull();
    expect(unid?.chains.map((c) => c.chain)).toEqual(["SOL", "NEAR"]);
  });

  it("keeps wrapped ZEC apart, and takes a group's kind from its largest chain", () => {
    expect(groups.find((g) => g.id === "ZEC:wrapped")?.synthetic).toBe(true);
    expect(groups.find((g) => g.id === "ETH")?.kind).toBe("native");
  });

  it("orders the groups largest first", () => {
    expect(groups[0]?.id).toBe("USDT");
  });

  it("totals each direction by kind, and the kinds add up to the whole", () => {
    const inKinds = tokenKindTotals(rows, "in");
    expect(inKinds).toEqual({
      native: 50 * ZEC,
      stable: 15 * ZEC,
      token: 2 * ZEC,
      unidentified: 12 * ZEC,
    });
    const all = rows.reduce((s, r) => s + r.in.zecAmountZat, 0);
    expect(Object.values(inKinds).reduce((s, v) => s + v, 0)).toBe(all);
  });
});
