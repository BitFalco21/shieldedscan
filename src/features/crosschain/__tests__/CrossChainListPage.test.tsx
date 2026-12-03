import { fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossChainTransfer } from "@/domain";
import { crossChainTransfers } from "@/fixtures/crosschain";
import { EMPTY_LIVE_LIST, type LiveList } from "@/lib/live-feed";
import type { LiveFeed } from "@/lib/use-live-feed";
import { formatUsdExact } from "@/lib/format";
import { NOW_BASIS } from "@/lib/usd-then-now";
import { EMPTY_CROSSCHAIN_FILTERS } from "../crossChainHref";
import { CrossChainListPage, type CrossChainListPageProps } from "../CrossChainListPage";

/**
 * The transfer list's then / now chip: one control above the table that flips every row's Zcash
 * leg, in SOURCE for an outbound row and DESTINATION for an inbound one, and nothing else.
 */

// The live feed, replaced so a test can hand the page rows that "arrived" after it rendered.
const live = vi.hoisted(() => ({ transfers: null as LiveList<CrossChainTransfer> | null }));
vi.mock("@/lib/use-live-feed", () => ({
  useLiveFeed: (): LiveFeed => ({
    status: "live",
    tip: null,
    blocks: EMPTY_LIVE_LIST,
    transactions: EMPTY_LIVE_LIST,
    transfers: live.transfers ?? EMPTY_LIVE_LIST,
  }),
}));

const base = crossChainTransfers[0]!;
const transfer = (over: Partial<CrossChainTransfer>): CrossChainTransfer => ({
  ...base,
  status: "completed",
  ...over,
});

// 10 ZEC each way, priced by the venue at $500 (Zcash leg) and $480 (far leg).
const inbound = transfer({
  id: "t-in",
  direction: "in",
  zecAmountZat: 1_000_000_000,
  usdValueAtSwap: 500,
  counterpartUsdAtSwap: 480,
  timestamp: base.timestamp,
});
const outbound = transfer({
  id: "t-out",
  direction: "out",
  zecAmountZat: 1_000_000_000,
  usdValueAtSwap: 510,
  counterpartUsdAtSwap: 490,
  timestamp: base.timestamp - 60,
});

const props: CrossChainListPageProps = {
  transfers: [inbound, outbound],
  now: base.timestamp,
  total: null,
  volume: null,
  filters: EMPTY_CROSSCHAIN_FILTERS,
  chains: [],
  newerHref: null,
  olderHref: null,
  newestHref: null,
  oldestHref: null,
  priceUsd: 70,
};

const CHIP = { name: /^Zcash-side values in dollars/ };
const NOW = formatUsdExact(700);

/** Each row's SOURCE and DESTINATION cell text. */
const legs = (): [string, string][] =>
  [...screen.getByRole("table").querySelectorAll("tbody tr")].map((row) => [
    row.children[0]!.textContent ?? "",
    row.children[1]!.textContent ?? "",
  ]);

beforeEach(() => {
  live.transfers = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CrossChainListPage then / now", () => {
  it("defaults to the venue's figures, with one chip above the table", () => {
    render(<CrossChainListPage {...props} />);
    const chips = screen.getAllByRole("button", CHIP);
    expect(chips).toHaveLength(1);
    const chip = chips[0]!;
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(chip.textContent).toBe("at swap");
    expect(chip.className).toContain("select-none");
    expect(chip.closest("table")).toBeNull();
    // A visible subject, so it does not read as the VALUE AT SWAP filter's state.
    expect(chip.parentElement!.textContent).toBe("ZEC SIDEat swap");
    expect(screen.getByRole("table").textContent).not.toMatch(/ now/);
    expect(screen.getByRole("table").textContent).not.toContain(NOW);
  });

  it("flips the Zcash leg in whichever column it sits, and no other figure", () => {
    render(<CrossChainListPage {...props} />);
    const [[inSource, inDest], [outSource, outDest]] = legs() as [
      [string, string],
      [string, string],
    ];
    fireEvent.click(screen.getByRole("button", CHIP));
    expect(screen.getByRole("button", CHIP).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", CHIP).textContent).toBe("now");
    const [[inSource2, inDest2], [outSource2, outDest2]] = legs() as [
      [string, string],
      [string, string],
    ];
    // Inbound: ZEC arrives, so its leg is DESTINATION; outbound: ZEC leaves, SOURCE.
    expect(inSource2).toBe(inSource);
    expect(inDest2).not.toBe(inDest);
    expect(inDest2).toContain(NOW);
    expect(outSource2).not.toBe(outSource);
    expect(outSource2).toContain(NOW);
    expect(outDest2).toBe(outDest);
    // Far legs keep the venue's figure: only ZEC's price is tracked.
    expect(inSource2).toContain(formatUsdExact(480));
    expect(outDest2).toContain(formatUsdExact(490));
    // Each flipped figure says what it is.
    const flipped = screen.getByRole("table").querySelectorAll(`span[title="${NOW_BASIS}"]`);
    expect(flipped).toHaveLength(2);
    for (const span of flipped) {
      // The word is in the text, so a copied or screenshotted row says which figure it is.
      expect(span.textContent).toBe(`≈ ${NOW} now`);
      expect(span.className).toContain("text-green");
      expect(span.className).toContain("whitespace-nowrap");
      expect(span.innerHTML).not.toContain("select-none");
    }

    fireEvent.click(screen.getByRole("button", CHIP));
    expect(legs()).toEqual([
      [inSource, inDest],
      [outSource, outDest],
    ]);
  });

  it("offers no chip without a live price", () => {
    render(<CrossChainListPage {...props} priceUsd={null} />);
    expect(screen.queryByRole("button", CHIP)).toBeNull();
  });

  it("offers no chip when no row has a Zcash-side dollar figure", () => {
    const unpriced = props.transfers.map((t) => ({ ...t, usdValueAtSwap: null }));
    render(<CrossChainListPage {...props} transfers={unpriced} />);
    expect(screen.queryByRole("button", CHIP)).toBeNull();
  });

  it("offers no chip when today's value equals every swap figure", () => {
    // 10 ZEC at $50 and $51 is $500 and $510: the venues' own figures.
    const same = [{ ...inbound }, { ...outbound, zecAmountZat: 1_020_000_000 }];
    render(<CrossChainListPage {...props} transfers={same} priceUsd={50} />);
    expect(screen.queryByRole("button", CHIP)).toBeNull();
  });

  it("renders no control in the server markup, only the chip's held room", () => {
    const html = renderToStaticMarkup(<CrossChainListPage {...props} />);
    expect(html).not.toContain("aria-pressed");
    expect(html).toContain('data-usd-chip="at swap"');
    // The label is held with the chip's room, so it does not arrive late either.
    expect(html).toContain("ZEC SIDE");
    // Dropped for a reader without JavaScript, who never gets the chip.
    expect(html).toContain("[@media(scripting:none)]:hidden");
    expect(html).not.toContain(NOW);
  });

  it("holds no room when no chip will come", () => {
    const html = renderToStaticMarkup(<CrossChainListPage {...props} priceUsd={null} />);
    expect(html).not.toContain("data-usd-chip");
  });

  it("flips rows the live feed adds after the reader pressed the chip", () => {
    const { rerender } = render(<CrossChainListPage {...props} />);
    fireEvent.click(screen.getByRole("button", CHIP));
    const arrived = transfer({
      id: "t-new",
      direction: "in",
      zecAmountZat: 2_000_000_000,
      usdValueAtSwap: 900,
      counterpartUsdAtSwap: 880,
      timestamp: base.timestamp + 60,
    });
    live.transfers = { rows: [arrived], freshIds: ["t-new"], status: "live" };
    rerender(<CrossChainListPage {...props} />);
    const [newest] = legs();
    expect(newest![1]).toContain(formatUsdExact(1400));
    expect(newest![0]).toContain(formatUsdExact(880));
    expect(screen.getByRole("button", CHIP).getAttribute("aria-pressed")).toBe("true");
  });

  it("stores nothing", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(<CrossChainListPage {...props} />);
    fireEvent.click(screen.getByRole("button", CHIP));
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe("");
    setItem.mockRestore();
  });
});
