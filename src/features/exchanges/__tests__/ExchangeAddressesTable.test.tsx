import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  EXCHANGES,
  EXCHANGE_MEMBERS,
  EXCHANGE_NAMES,
  exchangeHoldingTotals,
  type ExchangeAddressHoldings,
} from "@/domain";
import { getExchangeFlows } from "@/fixtures/exchange-flows";
import { getExchangeAddressHoldings } from "@/fixtures/exchange-reserves";
import { formatZecWhole } from "@/lib/format";
import { ExchangeAddressesTable, walletKind } from "../ExchangeAddressesTable";
import { ExchangeFlowTable } from "../ExchangeFlowTable";
import { ZecFigure } from "../ZecFigure";

const holdings = getExchangeAddressHoldings();

describe("ExchangeAddressesTable", () => {
  it("lists every labelled address, grouped by exchange, each linking to its page", () => {
    const { container } = render(<ExchangeAddressesTable holdings={holdings} exchange={null} />);
    const links = container.querySelectorAll('a[href^="/address/"]');
    expect(links.length).toBe(EXCHANGE_MEMBERS.length);
    for (const m of EXCHANGE_MEMBERS) {
      expect(container.querySelector(`tbody[data-exchange="${m.exchange}"]`)).not.toBeNull();
    }
  });

  it("states a group's total only when every address in it is known", () => {
    const { container } = render(<ExchangeAddressesTable holdings={holdings} exchange={null} />);
    for (const group of container.querySelectorAll("tbody[data-exchange]")) {
      const e = group.getAttribute("data-exchange");
      const rows = holdings.rows.filter((r) => r.exchange === e);
      const head = group.querySelector("tr")!;
      if (rows.some((r) => r.zat === null)) {
        expect(within(head as HTMLElement).getByText("unavailable")).toBeTruthy();
      } else {
        const total = rows.reduce((s, r) => s + r.zat!, 0);
        expect(head.textContent).toContain(formatZecWhole(total));
      }
    }
  });

  it("narrows to one exchange, its largest address first", () => {
    const { container } = render(<ExchangeAddressesTable holdings={holdings} exchange="gemini" />);
    expect(container.querySelectorAll("tbody[data-exchange]").length).toBe(1);
    const own = holdings.rows
      .filter((r) => r.exchange === "gemini" && r.zat !== null)
      .sort((a, b) => b.zat! - a.zat!);
    const first = container.querySelector('tbody[data-exchange="gemini"] a[href^="/address/"]');
    expect(first?.getAttribute("href")).toBe(`/address/${own[0]!.address}`);
  });

  it("ranks an address whose balance is unknown last, never as zero", () => {
    const one = holdings.rows.find((r) => r.exchange === "kraken")!;
    const rows: ExchangeAddressHoldings["rows"] = [
      { ...one, address: "t1unknown", zat: null, changeZat: null },
      { ...one, address: "t1zero", zat: 0, changeZat: 0 },
    ];
    const { container } = render(
      <ExchangeAddressesTable holdings={{ ...holdings, rows }} exchange="kraken" />,
    );
    const hrefs = [...container.querySelectorAll('a[href^="/address/"]')].map((a) =>
      a.getAttribute("href"),
    );
    expect(hrefs).toEqual(["/address/t1zero", "/address/t1unknown"]);
  });

  it("says so when the balances cannot be read", () => {
    render(<ExchangeAddressesTable holdings={null} exchange={null} />);
    expect(screen.getByText(/balances are/)).toBeTruthy();
  });

  it("names the wallet without the exchange every row of the group shares", () => {
    const coinbase = EXCHANGE_MEMBERS.find((m) => m.exchange === "coinbase")!;
    expect(walletKind(coinbase.address, "coinbase") ?? "").not.toMatch(/^Coinbase /);
    // A label that is only the exchange's name says nothing more: the cell is empty.
    for (const m of EXCHANGE_MEMBERS) {
      expect(walletKind(m.address, m.exchange)).not.toBe(EXCHANGE_NAMES[m.exchange]);
    }
  });
});

describe("the two exchange tables", () => {
  it("state the same holding per exchange, from one read", () => {
    const flows = getExchangeFlows(30);
    const { container } = render(
      <>
        <ExchangeFlowTable
          totals={flows.totals}
          holdings={holdings}
          selected={null}
          hrefFor={() => "/exchanges"}
        />
        <ExchangeAddressesTable holdings={holdings} exchange={null} />
      </>,
    );
    const totals = exchangeHoldingTotals(holdings.rows);
    for (const e of EXCHANGES) {
      const z = totals[e];
      if (z === null) continue;
      const group = container.querySelector(`tbody[data-exchange="${e}"] tr`)!;
      expect(group.textContent).toContain(formatZecWhole(z));
    }
  });
});

describe("ZecFigure", () => {
  it("gives a change under one ZEC its real precision, never a rounded zero", () => {
    const { container } = render(<ZecFigure zat={-110_000} signed />);
    expect(container.textContent).toContain("−0.0011");
    expect(container.textContent).not.toMatch(/−0 /);
  });
});
