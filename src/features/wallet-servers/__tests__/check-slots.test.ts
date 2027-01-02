import { describe, expect, it } from "vitest";
import { checkSlots } from "../check-slots";
import { slotText } from "../wallet-server-text";

const HOUR = 3_600;
const asOf = Date.UTC(2027, 0, 2, 11, 30) / 1000;
const at = (hoursBefore: number) => asOf - hoursBefore * HOUR;

describe("checkSlots", () => {
  it("keeps a full day as it is, late starts included", () => {
    const checks = Array.from({ length: 24 }, (_, i) => at(23.5 - i) + (i % 3) * 400);
    const slots = checkSlots(
      checks.map(() => "complete"),
      checks,
      asOf,
    );
    expect(slots.map((s) => s.at)).toEqual(checks);
    expect(slots.every((s) => s.ran && s.state === "complete")).toBe(true);
  });

  it("fills a lost check, without lending it the result beside it", () => {
    const slots = checkSlots(["complete", "warning"], [at(2.5), at(0.5)], asOf).slice(-3);
    expect(slots).toEqual([
      { at: at(2.5), state: "complete", ran: true },
      { at: at(1.5), state: null, ran: false },
      { at: at(0.5), state: "warning", ran: true },
    ]);
  });

  it("covers the hours before the first check and after the last one", () => {
    const slots = checkSlots(["complete"], [at(5.5)], asOf);
    expect(slots).toHaveLength(24);
    expect(slots.filter((s) => s.ran)).toHaveLength(1);
    expect(slots[0]!.at).toBeGreaterThanOrEqual(at(24));
    expect(slots.at(-1)!.at).toBe(at(0.5));
    expect(slots.map((s) => s.at)).toEqual(slots.map((s) => s.at).sort((a, b) => a - b));
  });

  it("has a whole day of gaps when nothing ran", () => {
    const slots = checkSlots([], [], asOf);
    expect(slots).toHaveLength(24);
    expect(slots.some((s) => s.ran)).toBe(false);
  });

  it("knows a server that was not in a check from a check that did not run", () => {
    const [slot] = checkSlots([null], [at(0.5)], asOf).slice(-1);
    expect(slot).toEqual({ at: at(0.5), state: null, ran: true });
  });
});

describe("slotText", () => {
  it("gives the minute of a check, and only about that of a gap", () => {
    expect(slotText({ at: at(1.5), ran: true })).toBe("2 Jan, 10:00 UTC");
    expect(slotText({ at: at(11.5), ran: false })).toBe("2 Jan, about 00:00 UTC");
  });
});
