import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EntityCard } from "@/domain";
import { AgentCard } from "../AgentCard";
import { withCard } from "../card-view";
import {
  ADDRESS_CARD,
  BLOCK_CARD,
  BUSY_BLOCK_CARD,
  COINBASE_CARD,
  CROWDED_CARD,
  HIDDEN_CARD,
  MIGRATION_CARD,
  PENDING_CARD,
  QUANTUM_CARD,
  SHIELDING_CARD,
} from "../testing/cards";

/** What each card says, and what it must never say. */

const text = (card: EntityCard) => {
  const { container, unmount } = render(<AgentCard card={card} />);
  const said = container.textContent ?? "";
  unmount();
  return said;
};

describe("a transaction's card", () => {
  it("states both sides, the fee, and the block, and links to the page in a new tab", () => {
    render(<AgentCard card={SHIELDING_CARD} />);
    const card = screen.getByRole("figure", { name: "Transaction" });
    for (const said of ["16,113.7966 ZEC", "16,113.79649 ZEC", "9 inputs", "0.00011 ZEC"])
      expect(card.textContent).toContain(said);
    expect(card.textContent).toContain("2026-12-30 01:16 UTC");
    const links = within(card).getAllByRole("link");
    expect(links.length).toBeGreaterThan(3);
    for (const link of links) expect(link.getAttribute("target")).toBe("_blank");
  });

  it("a migration's amounts are public, and only value that stayed inside is veiled", () => {
    expect(text(MIGRATION_CARD)).toContain("99,999.99996 ZEC");
    expect(text(MIGRATION_CARD)).not.toContain("▓");
    const hidden = text(HIDDEN_CARD);
    expect(hidden.match(/▓+/g)).toHaveLength(2);
    expect(hidden).not.toContain("0.00 ZEC");
  });

  it("says nothing went but the fee only when the figures add up to that", () => {
    const spent = { ...PENDING_CARD, outputs: HIDDEN_CARD.inputs };
    expect(text({ ...spent, feeZat: 1_611_379_660_000, restZat: 0 })).toContain(
      "Nothing but the fee",
    );
    for (const restZat of [null, 99_990_000]) {
      const said = text({ ...spent, restZat });
      expect(said).not.toContain("Nothing but the fee");
      expect(said).toContain("Not shown on this card");
      expect(said.includes("0.9999 ZEC went in beyond")).toBe(restZat !== null);
    }
  });

  it("an empty side beside Sprout is a gap in our index", () => {
    const sprout = { pool: "sprout", zat: "not-carried" } as const;
    const said = text({
      ...MIGRATION_CARD,
      pools: { ...MIGRATION_CARD.pools, from: [], also: [sprout] },
      restZat: null,
    });
    expect(said).toContain("Not in our index");
    expect(said).not.toContain("Not shown on this card");
  });

  it("a side cut short, a zero balance and Sprout each have their own words", () => {
    const said = text(CROWDED_CARD);
    expect(said).toContain("13,538 inputs");
    expect(said).toContain("too many to add up here");
    expect(said).toContain("Ironwood pool, its balance unchanged");
    expect(said).toContain("Sprout pool, amount not in our index");
    expect(said).toContain("1 output with no address");
    expect(said).toContain("0.00000001 ZEC");
  });

  it("a coinbase pays no fee, which is not an unknown one", () => {
    expect(text(COINBASE_CARD)).toContain("no fee");
    expect(text(COINBASE_CARD)).toContain("900 outputs, 899 addresses");
    expect(text(PENDING_CARD)).toContain("fee unknown");
  });

  it("a pending one is in no block and has no date but the read's", () => {
    const said = text(PENDING_CARD);
    expect(said).toContain("in none yet, read 2027-01-02");
    expect(said).not.toContain("1970");
  });
});

describe("a block's card", () => {
  it("names the pool, and draws a shield for each transaction of a small block", () => {
    const { container } = render(<AgentCard card={BLOCK_CARD} />);
    expect(screen.getByRole("link", { name: "Foundry USA" })).toBeTruthy();
    expect(container.querySelectorAll("li svg")).toHaveLength(8);
    expect(container.textContent).toContain("3 transparent, the coinbase included");
  });

  it("counts a large one, and says what is not known", () => {
    const { container } = render(<AgentCard card={BUSY_BLOCK_CARD} />);
    expect(container.querySelectorAll("li svg")).toHaveLength(2);
    expect(container.textContent).toContain("2,500 fully shielded");
    expect(container.textContent).not.toContain("0 mixed");
    expect(container.textContent?.match(/not known/g)).toHaveLength(2);
    expect(screen.getByRole("img", { name: /miner shielded/ })).toBeTruthy();
  });
});

describe("an address's card", () => {
  it("gives the whole address, exact figures, and the rank with its block", () => {
    const said = text(ADDRESS_CARD);
    expect(said).toContain(ADDRESS_CARD.address);
    expect(said).toContain("464,047.346097 ZEC");
    expect(said).toContain("rank 2 of transparent addresses at block 3,741,406");
    // The count was not read, which is not none.
    expect(said).not.toMatch(/\btransactions?\b/);
  });

  it("says why a holder has no rank, and nothing of one that holds nothing", () => {
    expect(text(QUANTUM_CARD)).toContain("not on the rich list at block 3,741,406");
    expect(text(QUANTUM_CARD)).toContain("can also be paid privately");
    expect(text({ ...QUANTUM_CARD, noRank: "not-read" })).toContain("rank not read");
    const empty = text({ ...QUANTUM_CARD, balanceZat: 0, totalSentZat: 1 });
    expect(empty).not.toMatch(/rank|rich list/);
  });
});

it("an answer keeps two cards, each once", () => {
  const two = withCard(withCard([], BLOCK_CARD), ADDRESS_CARD);
  expect(withCard(two, BLOCK_CARD)).toEqual(two);
  expect(withCard(two, SHIELDING_CARD)).toEqual(two);
});
