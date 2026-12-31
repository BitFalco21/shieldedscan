import { describe, expect, it } from "vitest";
import { onlyTheOpenDayIsPartial, partialDayNote } from "@/domain/day-facts";
import { largestFromDay, parseLargest } from "../largest-source";

const row = (over: Record<string, unknown> = {}) => ({
  rank: 1,
  txid: "ab".repeat(32),
  value: { zat: 35_747_830_210_000, zec: "357478.30210000" },
  kind: "transparent",
  height: 3_687_281,
  timestamp: 1_797_535_298,
  ...over,
});
const NOW = Date.UTC(2026, 11, 31, 14, 30) / 1000;
const TODAY_SO_FAR = "2026-12-31 is counted only up to 2026-12-31T14:18Z.";
const body = (
  rows: unknown,
  query: Record<string, unknown> = {},
  notes: unknown = [TODAY_SO_FAR],
) => ({
  coverage: { status: "partial", notes },
  query: { by: "transparent", from: "2026-12-02", to: null, limit: 3, ...query },
  data: { by: "transparent", transactions: rows },
});

describe("largest transactions", () => {
  it("maps the public rows, and no more than asked for", () => {
    expect(parseLargest(body([row(), row(), row()]), "2026-12-02", 2, NOW)).toEqual([
      { txid: "ab".repeat(32), zat: 35_747_830_210_000, timestamp: 1_797_535_298 },
      { txid: "ab".repeat(32), zat: 35_747_830_210_000, timestamp: 1_797_535_298 },
    ]);
  });

  it("refuses an answer to another question: all of history under a window's label", () => {
    expect(() => parseLargest(body([row()], { from: null }), "2026-12-02", 3, NOW)).toThrow(
      /different/,
    );
    expect(() => parseLargest(body([row()], { by: "shielding" }), "2026-12-02", 3, NOW)).toThrow(
      /different/,
    );
  });

  it("has no ranking while a day of the window is still to be counted", () => {
    const read = (notes: unknown) => parseLargest(body([row()], {}, notes), "2026-12-02", 3, NOW);
    expect(read([])).toHaveLength(1);
    expect(read(["2 of the window's days are not counted yet."])).toBeNull();
    expect(read(["Counted through 2026-12-28."])).toBeNull();
    expect(read([TODAY_SO_FAR, "A gap worded some new way."])).toBeNull();
    expect(() => read(null)).toThrow(/coverage/);
  });

  it("reads the API's own note: a day under way is no gap, one left behind is", () => {
    const at = (h: number, day = 31) => Date.UTC(2026, 11, day, h) / 1000;
    const note = (day: string, through: number) => [partialDayNote(day, through)];
    expect(partialDayNote("2026-12-31", Date.UTC(2026, 11, 31, 14, 18) / 1000)).toBe(TODAY_SO_FAR);
    expect(onlyTheOpenDayIsPartial(note("2026-12-31", at(13)), NOW)).toBe(true);
    expect(onlyTheOpenDayIsPartial(note("2026-12-31", at(4)), NOW)).toBe(false);
    expect(onlyTheOpenDayIsPartial(note("2026-12-28", at(20, 28)), NOW)).toBe(false);
    // Past midnight, yesterday is whole though not settled yet.
    expect(onlyTheOpenDayIsPartial(note("2026-12-30", at(1)), at(9))).toBe(true);
  });

  it("refuses a missing value rather than reading it as zero", () => {
    for (const bad of [{ value: { zat: null } }, { value: null }, { timestamp: null }]) {
      expect(() => parseLargest(body([row(bad)]), "2026-12-02", 3, NOW)).toThrow(/row 0/);
    }
    expect(() => parseLargest(body(null), "2026-12-02", 3, NOW)).toThrow(/no rows/);
    expect(() => parseLargest(null, "2026-12-02", 3, NOW)).toThrow(/shape/);
  });

  it("starts the window so that today is one of its days", () => {
    expect(largestFromDay(30, Date.UTC(2026, 11, 31, 23, 59) / 1000)).toBe("2026-12-02");
    expect(largestFromDay(1, Date.UTC(2026, 11, 31) / 1000)).toBe("2026-12-31");
  });
});
