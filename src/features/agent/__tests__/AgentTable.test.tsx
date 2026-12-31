import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ShownTable } from "@/domain";
import { AgentExchange } from "../AgentExchange";
import { AgentTable } from "../AgentTable";
import { newExchange } from "../exchange";
import { nextSort, tableCsv, tablePage, withTable } from "../table-view";
import { EXCHANGES_TABLE, LARGEST_TABLE, POOLS_TABLE } from "../testing/tables";

const firstCells = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0]!.textContent);
const rowOf = (name: string) =>
  screen
    .getAllByRole("row")
    .find((r) => within(r).queryAllByRole("cell")[0]?.textContent?.startsWith(name))!.textContent;

describe("the exchanges table", () => {
  it("prints the figures, the reason for a missing one, and never a rounded zero", () => {
    render(<AgentTable table={EXCHANGES_TABLE} />);
    expect(rowOf("Coinbase")).toContain("1,448,530");
    expect(rowOf("Coinbase")).toContain("−56,227");
    expect(rowOf("Binance")).toContain("+71,034");
    expect(rowOf("OKX")).toContain("first seen 2026-12-10");
    expect(rowOf("KuCoin")).toContain("unavailable");
    expect(rowOf("KuCoin")).not.toContain("0.0%");
    expect(rowOf("Gate")).toContain("0.00000001");
    expect(rowOf("7 of 8")).toContain("−332,744");
    // 66 addresses in all, less the 3 of the exchange the sum leaves out.
    expect(rowOf("7 of 8")).toMatch(/−332,74463$/);
  });

  it("states what its figures cover, and its own summary", () => {
    render(<AgentTable table={EXCHANGES_TABLE} />);
    const figure = screen.getByRole("figure", { name: "ZEC on exchanges' labelled addresses" });
    expect(figure.textContent).toContain("3 rose, 2 fell");
    expect(figure.textContent).toContain("Balance at the close of 2026-12-31 (block 3,734,552");
    expect(figure.textContent).toContain("change since the close of 2026-12-01.");
    expect(figure.textContent).toContain("The total balance covers 7 of the 8 exchanges.");
    expect(figure.textContent).toContain("The total change covers 6 of the 8 exchanges.");
  });

  it("reorders by a header, unknown last and the total beneath in both orders", () => {
    render(<AgentTable table={EXCHANGES_TABLE} />);
    const header = () => screen.getByRole("columnheader", { name: /^Change in ZEC/ });
    expect(header().getAttribute("aria-sort")).toBeNull();
    fireEvent.click(within(header()).getByRole("button"));
    expect(header().getAttribute("aria-sort")).toBe("descending");
    expect(firstCells()[0]).toBe("Binance");
    fireEvent.click(within(header()).getByRole("button"));
    expect(header().getAttribute("aria-sort")).toBe("ascending");
    expect(firstCells()).toEqual([
      "Gemini",
      "Coinbase",
      "Kraken",
      "Bitget",
      "Gate",
      "Binance",
      "OKX",
      "KuCoin",
      "7 of 8",
    ]);
  });

  it("calls the total all of them only when it is", () => {
    const total = { ...EXCHANGES_TABLE.total!, heldCovers: 8, changeCovers: 8 };
    render(<AgentTable table={{ ...EXCHANGES_TABLE, total }} />);
    expect(firstCells()).toContain("All 8");
    expect(screen.getByRole("figure").textContent).not.toContain("covers");
  });

  it("states no share when the whole is not known", () => {
    render(<AgentTable table={{ ...EXCHANGES_TABLE, total: null }} />);
    expect(screen.queryByRole("columnheader", { name: "Share of the total" })).toBeNull();
    expect(firstCells()).not.toContain("7 of 8");
  });
});

describe("the pools table", () => {
  it("keeps the unnamed blocks beneath the pools in every order", () => {
    render(<AgentTable table={POOLS_TABLE} />);
    expect(firstCells()).toEqual([
      "ViaBTC",
      "Foundry USA",
      "ZEC Mining Pool",
      "NiceHash",
      "Addresses no pool is named for",
      "Shielded coinbases naming no pool",
      "Paid to a bare public key",
    ]);
    fireEvent.click(
      within(screen.getByRole("columnheader", { name: "Reward in ZEC" })).getByRole("button"),
    );
    expect(firstCells().slice(0, 5)).toEqual([
      "Foundry USA",
      "ViaBTC",
      "NiceHash",
      "ZEC Mining Pool",
      "Addresses no pool is named for",
    ]);
    expect(rowOf("NiceHash")).toContain("<0.1%");
    expect(rowOf("ZEC Mining Pool")).toContain("unavailable");
  });

  it("keeps the figure asked for when it is narrow", () => {
    const { unmount } = render(<AgentTable table={POOLS_TABLE} />);
    const hidden = (name: string) =>
      screen.getByRole("columnheader", { name }).className.includes("hidden");
    expect([hidden("Blocks"), hidden("Reward in ZEC")]).toEqual([false, true]);
    unmount();
    const request = { ...POOLS_TABLE.request, sort: "reward" as const };
    render(<AgentTable table={{ ...POOLS_TABLE, request }} />);
    expect([hidden("Blocks"), hidden("Reward in ZEC")]).toEqual([true, false]);
  });
});

describe("the largest transactions table", () => {
  it("shows ten, then all, with every decimal", () => {
    render(<AgentTable table={LARGEST_TABLE} />);
    expect(screen.getAllByRole("row")).toHaveLength(11);
    expect(screen.getByText("872,943.01234567")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /show all 12/ }));
    expect(screen.getAllByRole("row")).toHaveLength(13);
  });

  it("links each row in a new tab, so the conversation is kept", () => {
    render(<AgentTable table={LARGEST_TABLE} />);
    const links = screen.getAllByRole("link");
    expect(links[0]!.getAttribute("href")).toBe(`/tx/${"0".repeat(64)}`);
    for (const link of links) expect(link.getAttribute("target")).toBe("_blank");
  });
});

describe("a table's copy and links", () => {
  it("copies exact amounts, and nothing where a figure is not known", () => {
    const exchanges = tableCsv(EXCHANGES_TABLE).split("\n");
    expect(exchanges[0]).toBe(
      "exchange,zec_2026-12-31_block_3734552,change_since_2026-12-01_block_3632687,addresses",
    );
    expect(exchanges[1]).toBe("Coinbase,1448530.00000000,-56227.00000000,34");
    expect(exchanges.at(-1)).toBe("KuCoin,,,3");
    expect(tableCsv(LARGEST_TABLE).split("\n")[1]).toBe(
      `${"0".repeat(64)},872943.01234567,2025-03-10,2848699`,
    );
    // Every row has the header's cells: no name carries a comma.
    for (const t of [EXCHANGES_TABLE, POOLS_TABLE, LARGEST_TABLE]) {
      const widths = tableCsv(t)
        .split("\n")
        .map((line) => line.split(",").length);
      expect(new Set(widths).size, t.kind).toBe(1);
    }
  });

  it("opens the page on the days asked for, when it has them", () => {
    // Its windows start on another day than the table's, so it is opened on its own.
    expect(tablePage(EXCHANGES_TABLE)?.href).toBe("/exchanges");
    expect(tablePage(POOLS_TABLE)?.href).toBe("/miners?window=30d");
    expect(tablePage(LARGEST_TABLE)).toBeNull();
  });

  it("turns a column round on a second press", () => {
    const held = { by: "held", order: "highest" } as const;
    expect(nextSort<"held" | "change">(held, "held").order).toBe("lowest");
    expect(nextSort<"held" | "change">(held, "change")).toEqual({ by: "change", order: "highest" });
  });
});

describe("tables in an exchange", () => {
  it("shows them beneath the answer, once each and at most two", () => {
    let tables: ShownTable[] = withTable([], EXCHANGES_TABLE);
    tables = withTable(tables, structuredClone(EXCHANGES_TABLE));
    expect(tables).toHaveLength(1);
    tables = withTable(withTable(tables, POOLS_TABLE), LARGEST_TABLE);
    expect(tables.map((t) => t.kind)).toEqual(["exchanges", "mining-pools"]);
    render(
      <AgentExchange
        exchange={{
          ...newExchange(1, "exchanges and pools", 0),
          answer: "The two tables show them.",
          status: "complete",
          tables,
        }}
        live={false}
        editable={false}
        busy={false}
        retryable={false}
        separated={false}
        onEdit={() => {}}
        onAskAgain={() => {}}
      />,
    );
    expect(screen.getAllByRole("figure")).toHaveLength(2);
  });

  it("stands under the opening sentence, before the detail", () => {
    render(
      <AgentExchange
        exchange={{
          ...newExchange(1, "exchanges", 0),
          answer: "Exchanges hold less.\n\nThe wallets are the labelled ones.",
          status: "complete",
          tables: [EXCHANGES_TABLE],
        }}
        live={false}
        editable={false}
        busy={false}
        retryable={false}
        separated={false}
        onEdit={() => {}}
        onAskAgain={() => {}}
      />,
    );
    const figure = screen.getByRole("figure");
    const at = (text: string) => figure.compareDocumentPosition(screen.getByText(text));
    expect(at("Exchanges hold less.")).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(at("The wallets are the labelled ones.")).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
