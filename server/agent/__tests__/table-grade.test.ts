import { describe, expect, it } from "vitest";
import { tableProblem, type TableExpectation } from "../evals/table-grade";
import { TABLE_CASES } from "../evals/cases/tables";
import { gradeAnswer } from "../evals/grade";
import { parseTableArgs } from "../tools/table-args";
import { isTableRefusal } from "../tools/table-refusal";
import type { ShownTable } from "@/domain";

const NOW = Date.UTC(2026, 11, 31, 10);

/** The verdict on one call, as if its table had been shown. */
function verdict(want: TableExpectation, args: Record<string, unknown>): string | null {
  const request = parseTableArgs(args, NOW);
  if (isTableRefusal(request)) throw new Error(request.message);
  return tableProblem(want, [{ kind: request.table, request } as ShownTable], NOW);
}

describe("the trial's verdict", () => {
  const month: TableExpectation = { table: "exchanges", windows: ["30d"] };

  it("accepts the window however it was spelled, and no other", () => {
    expect(verdict(month, { table: "exchanges", range: "30d" })).toBeNull();
    expect(verdict(month, { table: "exchanges", from: "2026-12-01" })).toBeNull();
    expect(verdict(month, { table: "exchanges", from: "2026-12-01", to: "2026-12-31" })).toBeNull();
    expect(verdict(month, { table: "exchanges", range: "7d" })).toMatch(/window 7d/);
    expect(verdict(month, { table: "exchanges", from: "2026-11-01" })).toMatch(/window/);
    expect(verdict(month, { table: "exchanges", from: "2026-12-01", to: "2026-12-20" })).toMatch(
      /window/,
    );
  });

  it("wants a window to today when the question names none", () => {
    const now: TableExpectation = { table: "exchanges" };
    expect(verdict(now, { table: "exchanges" })).toBeNull();
    expect(verdict(now, { table: "exchanges", from: "2026-10-01", to: "2026-11-01" })).toMatch(
      /window/,
    );
  });

  it("fails the wrong table, order, filter, measure or number of rows", () => {
    expect(verdict(month, { table: "mining-pools" })).toMatch(/table mining-pools/);
    expect(verdict({ table: "exchanges", order: ["lowest"] }, { table: "exchanges" })).toMatch(
      /order highest/,
    );
    expect(verdict({ table: "exchanges" }, { table: "exchanges", only: ["binance"] })).toMatch(
      /only binance/,
    );
    const largest = { table: "largest-transactions", by: "migration", range: "all" };
    expect(
      verdict({ table: "largest-transactions", windows: ["all"], by: ["shielding"] }, largest),
    ).toMatch(/by migration/);
    expect(verdict({ table: "largest-transactions", windows: ["all"], rows: 5 }, largest)).toMatch(
      /10 rows/,
    );
  });

  it("takes three months as days or as calendar months", () => {
    const quarter: TableExpectation = { table: "exchanges", windows: ["90d"] };
    for (const from of ["2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03"]) {
      expect(verdict(quarter, { table: "exchanges", from }), from).toBeNull();
    }
    expect(verdict(quarter, { table: "exchanges", from: "2026-09-20" })).toMatch(/window/);
  });

  it("takes an open end only while the end asked for is still to come", () => {
    const year: TableExpectation = {
      table: "exchanges",
      windows: [{ from: "2026-01-01", to: "2027-01-01" }],
    };
    const open = { table: "exchanges", from: "2026-01-01" };
    expect(verdict(year, open)).toBeNull();
    const request = parseTableArgs(open, NOW);
    const later = NOW + 3 * 86_400_000;
    expect(tableProblem(year, [{ kind: "exchanges", request } as ShownTable], later)).toMatch(
      /window/,
    );
  });

  it("reaches the case's grade, for the wrong table and for a needless one", () => {
    const request = parseTableArgs({ table: "exchanges" }, NOW);
    const tables = { shown: [{ kind: "exchanges", request } as ShownTable], nowMs: NOW };
    const seen = {
      question: "q",
      answer: "a",
      rawAnswer: "a",
      toolsCalled: ["make_table"],
      tables,
    };
    const one = (id: string) => TABLE_CASES.find((c) => c.id === id)!;
    expect(gradeAnswer(one("table-exchanges-1"), seen).failures).toEqual([]);
    expect(gradeAnswer(one("table-pools-1"), seen).failures).toHaveLength(1);
    expect(gradeAnswer(one("no-table-concept"), seen).failures).toHaveLength(1);
    expect(
      gradeAnswer(one("no-table-concept"), { ...seen, tables: { shown: [], nowMs: NOW } }).failures,
    ).toEqual([]);
  });

  it("fails no table and more than one", () => {
    expect(tableProblem(month, [], NOW)).toBe("showed no table");
    const t = { kind: "exchanges" } as ShownTable;
    expect(tableProblem(month, [t, t], NOW)).toMatch(/2 tables/);
  });
});
