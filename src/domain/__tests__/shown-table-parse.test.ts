import { describe, expect, it } from "vitest";
import { exchangeUnseen, parseShownTable, rankRows, tableDays, tableSummary } from "@/domain";
import { EXCHANGES_TABLE, LARGEST_TABLE, POOLS_TABLE } from "@/features/agent/testing/tables";

const copy = <T>(t: T): T => structuredClone(t);

describe("a table off the wire", () => {
  it.each([EXCHANGES_TABLE, POOLS_TABLE, LARGEST_TABLE])("is read whole: $kind", (t) => {
    expect(parseShownTable(copy(t))).toEqual(t);
  });

  it("loses anything it does not name", () => {
    expect(parseShownTable({ ...copy(LARGEST_TABLE), html: "<b>x</b>" })).toEqual(LARGEST_TABLE);
  });

  const broken: [string, (t: Record<string, unknown>) => unknown][] = [
    ["another version", (t) => ({ ...t, v: 2 })],
    ["another kind", (t) => ({ ...t, kind: "wallets" })],
    ["no rows", (t) => ({ ...t, rows: [] })],
    [
      "a repeated row",
      (t) => ({ ...t, rows: [...(t.rows as unknown[]), (t.rows as unknown[])[0]] }),
    ],
    ["rows of the wrong shape", (t) => ({ ...t, rows: [null] })],
    ["another table's request", (t) => ({ ...t, request: { table: "other" } })],
  ];
  it.each(broken)("is dropped with %s", (_, change) => {
    for (const t of [EXCHANGES_TABLE, POOLS_TABLE, LARGEST_TABLE]) {
      expect(parseShownTable(change(copy(t) as unknown as Record<string, unknown>))).toBeNull();
    }
  });

  it.each([null, undefined, 3, "x", [], {}])("is never made of %j", (raw) => {
    expect(parseShownTable(raw)).toBeNull();
  });

  it("is dropped when a figure is missing rather than null", () => {
    const t = copy(EXCHANGES_TABLE);
    delete (t.rows[0] as Partial<(typeof t.rows)[0]>).heldZat;
    expect(parseShownTable(t)).toBeNull();
  });

  it("is dropped when an exchange or a pool is not one this site labels", () => {
    const e = copy(EXCHANGES_TABLE) as unknown as { rows: { id: string }[] };
    e.rows[0]!.id = "mtgox";
    expect(parseShownTable(e)).toBeNull();
    const p = copy(POOLS_TABLE) as unknown as { rows: { id: string }[] };
    p.rows[0]!.id = "toString";
    expect(parseShownTable(p)).toBeNull();
  });

  it("is dropped when the pools' blocks do not add up to the window's", () => {
    expect(parseShownTable({ ...copy(POOLS_TABLE), blocks: POOLS_TABLE.blocks + 1 })).toBeNull();
  });

  it("is dropped when a txid is not one", () => {
    const t = copy(LARGEST_TABLE);
    t.rows[0]!.txid = "../address/x";
    expect(parseShownTable(t)).toBeNull();
  });

  it("is dropped when a day or a time is not one a date can be made of", () => {
    const t = copy(LARGEST_TABLE);
    t.rows[0]!.timestamp = 1e14;
    expect(parseShownTable(t)).toBeNull();
    const closing = { ...EXCHANGES_TABLE.closing, day: "2026-13-41" };
    expect(parseShownTable({ ...copy(EXCHANGES_TABLE), closing })).toBeNull();
  });
});

describe("what the page works out from the rows", () => {
  it("ranks an unknown figure last in both orders", () => {
    const rows = [{ z: 2 }, { z: null }, { z: 5 }];
    expect(rankRows(rows, (r) => r.z, "highest").map((r) => r.z)).toEqual([5, 2, null]);
    expect(rankRows(rows, (r) => r.z, "lowest").map((r) => r.z)).toEqual([2, 5, null]);
  });

  it("says first seen only where that is why the figure is missing", () => {
    const row = { id: "okx", addresses: 1, firstSeen: "2026-11-03" } as const;
    // Before its first use neither figure exists; after it, a missing balance is one not read.
    expect(exchangeUnseen({ ...row, heldZat: null, changeZat: null }, "2026-09-30")).toEqual({
      held: "2026-11-03",
      change: "2026-11-03",
    });
    expect(exchangeUnseen({ ...row, heldZat: null, changeZat: null }, "2026-12-31")).toEqual({
      held: null,
      change: "2026-11-03",
    });
  });

  it("states the days without the order, which a reader can change", () => {
    expect(tableDays(EXCHANGES_TABLE)).toBe(
      "balance at the close of 2026-12-31 (block 3,734,552, today so far), change since the close of 2026-12-01",
    );
    expect(tableDays(POOLS_TABLE)).not.toContain("ordered");
    expect(tableSummary(EXCHANGES_TABLE)).toBe(
      "3 rose, 2 fell, 1 did not change, 2 with no change to state.",
    );
  });
});
