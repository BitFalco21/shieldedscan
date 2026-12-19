import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
// A test may read the fixture modules directly; app code never does.
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import { KEY_NOTE, KeyOnChainPanel } from "../KeyOnChainPanel";
import { PostQuantumPanel } from "../PostQuantumPanel";
import { SpendCostPanel } from "../SpendCostPanel";

const read = getQuantumChainAnalytics();

describe("Public key on chain", () => {
  it("states the share as a floor, at its block, with rows that add up to the pool", () => {
    const { container } = render(
      <KeyOnChainPanel status={read.keyStatus} history={read.keyShareHistory} />,
    );
    expect(
      screen.getByText("block 3,693,877 · 19 Dec 2026", {
        normalizer: (t) => t.replace(/\s+/g, " "),
      }),
    ).toBeTruthy();
    expect(screen.getByText("55.5%")).toBeTruthy();
    expect(
      screen.getByText(
        "of transparent ZEC, at least 6,723,027 ZEC, sits at addresses whose public key is already on the Zcash chain.",
      ),
    ).toBeTruthy();
    const table = screen.getByRole("table");
    const row = (name: string) => within(table).getByRole("rowheader", { name }).parentElement!;
    expect(within(row("Key on chain (spent before)")).getByText("55.54%")).toBeTruthy();
    expect(within(row("Key on chain (spent before)")).getByText("286,760")).toBeTruthy();
    expect(
      within(row("Other scripts (key written in the script)")).getByText("0.01%"),
    ).toBeTruthy();
    expect(within(row("Post-quantum coins")).getByText("<0.01%")).toBeTruthy();
    expect(within(row("Other scripts (key written in the script)")).getByText("—")).toBeTruthy();
    expect(within(row("Post-quantum coins")).getByText("129")).toBeTruthy();
    expect(
      within(row("Total, equal to the transparent pool")).getByText("12,105,761"),
    ).toBeTruthy();
    expect(screen.getByText(KEY_NOTE)).toBeTruthy();
    expect(screen.getByText("Recording from 18 Dec 2026")).toBeTruthy();
    expect(container.textContent).not.toMatch(/exposed|at risk/i);
  });

  it("never draws a line from one recorded day, and says when nothing is read", () => {
    render(<KeyOnChainPanel status={null} history={read.keyShareHistory!.slice(1)} />);
    expect(screen.getByText("Recording from 19 Dec 2026")).toBeTruthy();
    expect(screen.getByText("The line starts with the second recorded day.")).toBeTruthy();
    expect(screen.getByText(/split of the transparent pool/)).toBeTruthy();
  });
});

describe("Post-quantum coins since NU8", () => {
  it("states the balance, the addresses, the spends and NU8's day", () => {
    render(<PostQuantumPanel pq={read.postQuantum} />);
    expect(screen.getByText("128.94 ZEC")).toBeTruthy();
    expect(
      screen.getByText("block 3,693,877 · 19 Dec 2026", {
        normalizer: (t) => t.replace(/\s+/g, " "),
      }),
    ).toBeTruthy();
    expect(screen.getByText("58 addresses")).toBeTruthy();
    expect(screen.getByText("242 spends")).toBeTruthy();
    expect(screen.getByText("day 3 · NU8 at block 3,685,000")).toBeTruthy();
  });
});

describe("The cost of a post-quantum spend", () => {
  it("compares the medians with their samples and shares", () => {
    const { container } = render(<SpendCostPanel cost={read.spendCost} />);
    expect(screen.getByText("33× larger")).toBeTruthy();
    expect(container.textContent).toContain("than a legacy spend, at the median");
    expect(container.textContent).toContain(
      "Blocks 3,685,000–3,693,877, computed 19 Dec 2026 17:06 UTC.",
    );
    expect(screen.getByText("8,034 bytes")).toBeTruthy();
    expect(screen.getByText("240 bytes")).toBeTruthy();
    expect(container.textContent).toContain(
      "1 input, 1–2 outputs, since NU8: 40 post-quantum and 4,131 legacy spends. Post-quantum transactions are 1.7% of transactions and 5.2% of transaction bytes since NU8.",
    );
  });

  it("says unavailable rather than inventing a cost", () => {
    render(<SpendCostPanel cost={null} />);
    expect(screen.getByText(/spend comparison/)).toBeTruthy();
  });
});
