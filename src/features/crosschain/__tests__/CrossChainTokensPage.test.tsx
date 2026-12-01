import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CrossChainTokenRow, CrossChainTokenSummary } from "@/domain";
import { CrossChainTokensPage } from "../CrossChainTokensPage";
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
    // In: 30 of 100 ZEC were stablecoins; out: 60 of 100.
    expect(
      screen.getByText(
        /^Stablecoins bought 30% of the ZEC that came in over the last 90 days, and 60% of the ZEC that left became stablecoins\.$/,
      ),
    ).toBeTruthy();
  });

  it("states the unidentified share of all ZEC crossed, and counts named tokens only", () => {
    render(<CrossChainTokensPage summary={SUMMARY} range="90d" />);
    const unidentified = screen.getByText("UNIDENTIFIED").parentElement as HTMLElement;
    // 30 of 200 ZEC.
    expect(within(unidentified).getByText("15.0%")).toBeTruthy();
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
