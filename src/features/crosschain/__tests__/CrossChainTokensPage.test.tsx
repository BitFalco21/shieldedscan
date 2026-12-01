import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CrossChainTokenRow, CrossChainTokenSummary } from "@/domain";
import { CrossChainTokensPage } from "../CrossChainTokensPage";
import { MIN_PART_UNITS, drawnWidths } from "../TokenKindBars";
import { stablecoinHeadline } from "../token-copy";

const ZEC = 1e8;
const side = (zec: number, transfers = 1) => ({
  transfers,
  zecAmountZat: zec * ZEC,
  usdAtSwap: zec * 400,
  usdCoveredTransfers: transfers,
});
const none = side(0, 0);

function row(chain: string, asset: string, inZec: number, outZec: number, synthetic = false) {
  return {
    chain,
    asset,
    synthetic,
    in: inZec > 0 ? side(inZec) : none,
    out: outZec > 0 ? side(outZec) : none,
  } satisfies CrossChainTokenRow;
}

const SUMMARY: CrossChainTokenSummary = {
  windowDays: 90,
  windowStart: Date.UTC(2026, 8, 3) / 1000,
  rows: [
    row("BTC", "BTC", 40, 30),
    row("TRON", "USDT", 20, 40),
    row("ETH", "USDT", 10, 20),
    row("SOL", "SOL asset", 20, 5),
    row("NEAR", "NEAR asset", 5, 0),
    row("MAYA", "ZEC", 5, 5, true),
  ],
  firstAt: Date.UTC(2026, 8, 3) / 1000,
  lastAt: Date.UTC(2026, 11, 1) / 1000,
};

describe("CrossChainTokensPage", () => {
  it("leads with the stablecoin share of each direction, over the window", () => {
    render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    // In: 30 of 100 ZEC were stablecoins; out: 60 of 100. Both directions hold unidentified
    // tokens, which may be stablecoins too, so both shares are floors.
    expect(
      screen.getByText(
        /^Stablecoins bought at least 30% of the ZEC that came in over the last 90 days, and at least 60% of the ZEC that left became stablecoins\.$/,
      ),
    ).toBeTruthy();
    const arriving = screen.getByText("ZEC IN FOR STABLECOINS").parentElement as HTMLElement;
    expect(within(arriving).getByText("≥ 30.0%")).toBeTruthy();
  });

  it("states a stablecoin share plainly where nothing in that direction is unidentified", () => {
    const named = { ...SUMMARY, rows: SUMMARY.rows.filter((r) => !r.asset.includes(" ")) };
    render(<CrossChainTokensPage summary={named} range="90d" />);
    expect(screen.getByText(/^Stablecoins bought 40% of the ZEC/)).toBeTruthy();
    const arriving = screen.getByText("ZEC IN FOR STABLECOINS").parentElement as HTMLElement;
    expect(within(arriving).getByText("40.0%")).toBeTruthy();
  });

  it("states each direction's unidentified share, and counts named tokens only", () => {
    render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    const unidentified = screen.getByText("UNIDENTIFIED").parentElement as HTMLElement;
    // In: 25 of 100 ZEC; out: 5 of 100.
    expect(within(unidentified).getByText("25% · 5%")).toBeTruthy();
    expect(within(unidentified).getByText("of ZEC in · out, named by contract only")).toBeTruthy();
    const tokens = screen.getByText("TOKENS", { selector: ".stat-card-label" })
      .parentElement as HTMLElement;
    expect(within(tokens).getByText("3")).toBeTruthy();
  });

  it("names an unnamed contract as unidentified, never as its chain's coin", () => {
    const { container } = render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    const body = container.querySelector('tbody[data-token="unidentified"]') as HTMLElement;
    expect(within(body).getByText("unidentified token")).toBeTruthy();
    expect(within(body).queryByText("SOL")).toBeNull();
    expect(within(body).getByText(/on Solana/)).toBeTruthy();
  });

  it("opens a multi-chain token's chains by a checkbox that works without JavaScript", () => {
    const { container } = render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    const usdt = container.querySelector('tbody[data-token="USDT"]') as HTMLElement;
    const toggle = within(usdt).getByRole("checkbox") as HTMLInputElement;
    // USDT is open at rest; its chain rows are drawn either way and shown by CSS.
    expect(toggle.checked).toBe(true);
    expect(usdt.querySelectorAll("tr[data-token-chain]")).toHaveLength(2);
    const btc = container.querySelector('tbody[data-token="BTC"]') as HTMLElement;
    expect(within(btc).queryByRole("checkbox")).toBeNull();
  });

  it("labels a token's toggle with the token's name", () => {
    render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    expect(screen.getByRole("checkbox", { name: "USDT, 2 chains" })).toBeTruthy();
  });

  it("names a chain's coin with no known ticker by its chain, with the chain's mark", () => {
    const summary = {
      ...SUMMARY,
      rows: [...SUMMARY.rows, row("MIDEN", "MIDEN native coin", 1, 0)],
    };
    const { container } = render(<CrossChainTokensPage summary={summary} range="90d" />);
    const body = container.querySelector('tbody[data-token="MIDEN native coin"]') as HTMLElement;
    expect(within(body).getByText("MIDEN native coin")).toBeTruthy();
    expect(within(body).queryByText("?")).toBeNull();
    expect(within(body).queryByText(/unidentified/)).toBeNull();
  });

  it("prints a direction nothing crossed as 0, and an amount below the grain as <0.01", () => {
    const summary = {
      ...SUMMARY,
      rows: [...SUMMARY.rows, { ...row("BSC", "BUSD", 0, 0), out: side(0.004) }],
    };
    const { container } = render(<CrossChainTokensPage summary={summary} range="90d" />);
    const busd = container.querySelector('tbody[data-token="BUSD"] tr') as HTMLElement;
    const cells = [...busd.querySelectorAll("td")].map((td) => td.textContent);
    expect(cells.slice(1, 3)).toEqual(["0", "<0.01"]);
  });

  it("prints whole coins to 10K, tenths to 100K, then whole thousands", () => {
    const summary = {
      ...SUMMARY,
      rows: [
        ...SUMMARY.rows,
        row("BSC", "BNB", 509_420, 4_180.6),
        row("BSC", "BUSD", 12_345, 99.5),
      ],
    };
    const { container } = render(<CrossChainTokensPage summary={summary} range="90d" />);
    const cells = (id: string) =>
      [
        ...(
          container.querySelector(`tbody[data-token="${id}"] tr`) as HTMLElement
        ).querySelectorAll("td"),
      ]
        .slice(1, 3)
        .map((td) => td.textContent);
    expect(cells("BNB")).toEqual(["509K", "4,181"]);
    expect(cells("BUSD")).toEqual(["12.3K", "99.50"]);
  });

  it("states every kind's share of each direction as text, not only in the bar", () => {
    const { container } = render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    const stable = container.querySelector('[data-kind-legend="stable"]') as HTMLElement;
    expect(stable.textContent).toMatch(/stablecoins\s*30% in · 60% out/);
  });

  it("marks a wrapped claim as wrapped", () => {
    const { container } = render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    const wrapped = container.querySelector('tbody[data-token="ZEC:wrapped"]') as HTMLElement;
    expect(within(wrapped).getByText("wrapped")).toBeTruthy();
  });

  it("says so when the window holds no swaps, and draws no tiles", () => {
    render(<CrossChainTokensPage summary={{ ...SUMMARY, rows: [] }} range="30d" />);
    expect(
      screen.getByText("No swaps recorded at these protocols in the last 30 days."),
    ).toBeTruthy();
    expect(screen.queryByText("UNIDENTIFIED")).toBeNull();
  });
});

describe("stablecoinHeadline", () => {
  const kinds = (stable: number, other: number) => ({
    native: other,
    stable,
    token: 0,
    unidentified: 0,
  });

  it("never rounds a real share to zero", () => {
    expect(stablecoinHeadline(kinds(1, 999), kinds(0, 1), null)).toBe(
      "Stablecoins bought <1% of the ZEC that came in, and 0% of the ZEC that left became stablecoins.",
    );
  });

  it("handles an empty direction", () => {
    expect(stablecoinHeadline(kinds(0, 0), kinds(1, 1), "the last 30 days")).toBe(
      "No ZEC came in over the last 30 days, and 50% of the ZEC that left became stablecoins.",
    );
  });
});

describe("drawnWidths", () => {
  it("draws a kind that carried anything at least the minimum, taking it from the largest", () => {
    const drawn = drawnWidths([90, 9.9, 0.1, 0]);
    expect(drawn[2]).toBe(MIN_PART_UNITS);
    expect(drawn[3]).toBe(0);
    expect(drawn[0]).toBeCloseTo(90 - (MIN_PART_UNITS - 0.1), 10);
    expect(drawn.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10);
  });

  it("leaves widths alone when every part is wide enough", () => {
    expect(drawnWidths([60, 40, 0, 0])).toEqual([60, 40, 0, 0]);
  });
});
