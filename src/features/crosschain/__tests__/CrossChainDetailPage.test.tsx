import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { crossChainTransfers } from "@/fixtures/crosschain";
import { CrossChainDetailPage } from "../CrossChainDetailPage";

/**
 * The action box states what happened and nothing else; what this explorer cannot vouch for
 * about the foreign leg is a tip beside that leg's label. The tip must land on the non-Zcash
 * side in both directions — SOURCE inbound, DESTINATION outbound.
 */
const inbound = crossChainTransfers.find((t) => t.direction === "in")!;
const outbound = crossChainTransfers.find((t) => t.direction === "out")!;

describe("the transfer page's far-side note", () => {
  it("is not in the action box", () => {
    const { container } = render(<CrossChainDetailPage transfer={outbound} zcashTxHref={null} />);
    const box = container.querySelector('section[aria-label="What happened"]')!;
    expect(box.textContent).not.toContain("NOT ON CHAIN");
    expect(box.textContent).not.toContain("venue’s report");
  });

  it("sits beside DESTINATION on an outbound crossing, and nowhere else", () => {
    render(<CrossChainDetailPage transfer={outbound} zcashTxHref={null} />);
    const tip = screen.getByRole("button", { name: "What is destination chain?" });
    expect(screen.getByRole("tooltip").textContent).toMatch(/side is the venue’s report/);
    expect(tip.closest(".relative")!.textContent).toContain("DESTINATION");
    expect(screen.queryByRole("button", { name: "What is source chain?" })).toBeNull();
  });

  it("sits beside SOURCE on an inbound crossing, and nowhere else", () => {
    render(<CrossChainDetailPage transfer={inbound} zcashTxHref={null} />);
    const tip = screen.getByRole("button", { name: "What is source chain?" });
    expect(screen.getByRole("tooltip").textContent).toMatch(/only the Zcash leg is checked here/);
    expect(tip.closest(".relative")!.textContent).toContain("SOURCE");
    expect(screen.queryByRole("button", { name: "What is destination chain?" })).toBeNull();
  });
});

describe("the Zcash leg's then / now chip", () => {
  const priced = (t: typeof inbound) =>
    t.usdValueAtSwap !== null && t.counterpartUsdAtSwap !== null;
  const both = (dir: "in" | "out") =>
    crossChainTransfers.find((t) => t.direction === dir && priced(t))!;

  it.each(["in", "out"] as const)(
    "sits on the Zcash leg only, %s, and flips its figure to today's value",
    (dir) => {
      const transfer = both(dir);
      const { container } = render(
        <CrossChainDetailPage transfer={transfer} zcashTxHref={null} nowPriceUsd={1_000} />,
      );
      const chips = screen.getAllByRole("button", { name: /instead of at swap/ });
      expect(chips).toHaveLength(1);
      const chip = chips[0]!;
      expect(chip.textContent).toBe("at swap");
      // The leg holding the chip is the Zcash one, whichever side it is on.
      const leg = chip.closest(".flex-1")!;
      expect(leg.textContent).toContain("ZEC");
      expect(leg.textContent).toContain(dir === "in" ? "DESTINATION" : "SOURCE");
      const zec = transfer.zecAmountZat / 100_000_000;
      const today = (zec * 1_000).toLocaleString("en-US", { style: "currency", currency: "USD" });
      fireEvent.click(chip);
      expect(chip.getAttribute("aria-pressed")).toBe("true");
      expect(leg.textContent).toContain(today);
      // VALUE AT SWAP is labelled as the swap's figure and stays it.
      expect(container.textContent).toMatch(/VALUE AT SWAP/);
    },
  );

  it("offers nothing without today's price", () => {
    render(<CrossChainDetailPage transfer={both("in")} zcashTxHref={null} nowPriceUsd={null} />);
    expect(screen.queryByRole("button", { name: /instead of at swap/ })).toBeNull();
  });
});
