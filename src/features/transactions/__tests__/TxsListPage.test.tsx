import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transactions } from "@/fixtures/transactions";
import { TxsListPage, type TxsListPageProps } from "../TxsListPage";

/** The pool filter's claims: named and removable when applied, and no rows when it was not. */

const props: TxsListPageProps = {
  txs: [transactions[0]!],
  now: transactions[0]!.timestamp,
  activeKind: "all",
  activePool: null,
  poolUnavailable: false,
  totalForKind: null,
  dailyUsd: {},
  priceUsd: null,
  counts: { all: 100, shielded: 40 },
  fees24h: null,
  txCount24h: null,
  newerHref: null,
  olderHref: null,
  newestHref: "/txs",
  oldestHref: null,
};

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const poolFilter = () => screen.queryByRole("navigation", { name: "Active pool filter" });

describe("TxsListPage pool filter", () => {
  it("names the applied pool as a removable filter, with no kind chip lit", () => {
    render(<TxsListPage {...props} activePool="sprout" />);
    const nav = poolFilter();
    expect(nav).not.toBeNull();
    const remove = within(nav!).getByRole("link", { name: /Remove SPROUT/ });
    expect(remove.getAttribute("href")).toBe("/txs");
    const kinds = screen.getByRole("navigation", { name: "Filter by privacy kind" });
    expect(kinds.querySelector('[aria-current="page"]')).toBeNull();
    // Kind chips leave the pool view rather than combining with it.
    expect(within(kinds).getByRole("link", { name: "SHIELDED" }).getAttribute("href")).toBe(
      "/txs?kind=shielded",
    );
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("shows no rows, and says the filter is unavailable, when the pool was not applied", () => {
    render(<TxsListPage {...props} activePool="orchard" poolUnavailable txs={[]} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/Filtering by pool is/).textContent).toMatch(/unavailable/);
    // Still removable, so the reader has a way back.
    expect(poolFilter()).not.toBeNull();
  });

  it("names the pool in its empty state", () => {
    render(<TxsListPage {...props} activePool="ironwood" txs={[]} />);
    expect(screen.getByText(/No Ironwood transactions/)).toBeTruthy();
  });

  it("renders no pool filter and keeps the kind chip lit without a pool", () => {
    render(<TxsListPage {...props} activeKind="shielded" />);
    expect(poolFilter()).toBeNull();
    const kinds = screen.getByRole("navigation", { name: "Filter by privacy kind" });
    expect(kinds.querySelector('[aria-current="page"]')?.textContent).toBe("SHIELDED");
  });
});

describe("TxsListPage fee column, then / now", () => {
  const paid = transactions.filter((t) => !t.isCoinbase && t.feeZat !== null).slice(0, 2);
  const day = new Date(paid[0]!.timestamp * 1000).toISOString().slice(0, 10);
  // Ten days later, so the rows' own day is not today and its stored price applies.
  const later = paid[0]!.timestamp + 10 * 86_400;
  const priced = { ...props, txs: paid, now: later, dailyUsd: { [day]: 20_000 } };
  const feeHeader = () => screen.getByRole("columnheader", { name: /FEE/ });
  const valueCells = () =>
    [...screen.getByRole("table").querySelectorAll("tbody tr")].map(
      (row) => row.children[3]!.textContent,
    );

  it("defaults to each row's own day and flips the FEE column only", () => {
    render(<TxsListPage {...priced} priceUsd={40_000} />);
    const table = screen.getByRole("table");
    const before = table.textContent ?? "";
    const values = valueCells();
    const chip = within(feeHeader()).getByRole("button");
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(chip.textContent).toBe("then");
    const fee = paid[0]!.feeZat! / 100_000_000;
    expect(table.textContent).toContain(`$${(fee * 20_000).toFixed(2)}`);

    fireEvent.click(chip);
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(table.textContent).not.toBe(before);
    // Today's price is twice the day's, so each fee's dollar figure doubles.
    expect(table.textContent).toContain(`$${(fee * 40_000).toFixed(2)}`);
    expect(valueCells()).toEqual(values);
    // Each flipped figure says what it is, so one row read alone cannot pass as the day's value.
    const flipped = table.querySelectorAll('tbody span[title="today\'s value of this amount"]');
    expect(flipped.length).toBe(paid.length);
    for (const span of flipped) expect(span.className).toContain("text-green");
  });

  it("keeps the header's plain name; the chip carries its own", () => {
    render(<TxsListPage {...priced} priceUsd={40_000} />);
    const header = screen.getByRole("columnheader", { name: "FEE" });
    expect(within(header).getByRole("button").getAttribute("aria-label")).toMatch(
      /^fee column in dollars, now: /,
    );
  });

  it("offers no chip when today's price equals the day's", () => {
    render(<TxsListPage {...priced} priceUsd={20_000} />);
    expect(within(feeHeader()).queryByRole("button")).toBeNull();
  });

  it("offers no chip without a live price", () => {
    render(<TxsListPage {...priced} priceUsd={null} />);
    expect(within(feeHeader()).queryByRole("button")).toBeNull();
  });

  it("renders no control in the server markup", () => {
    const html = renderToStaticMarkup(<TxsListPage {...priced} priceUsd={40_000} />);
    expect(html).not.toContain("aria-pressed");
  });
});
