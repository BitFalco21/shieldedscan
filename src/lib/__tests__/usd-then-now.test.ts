import { describe, expect, it } from "vitest";
import {
  priceBasisLabel,
  usdChipLabel,
  usdFlipChanges,
  usdPairAtDay,
  usdShown,
} from "@/lib/usd-then-now";

describe("usdFlipChanges", () => {
  it("is true only when both figures exist and differ", () => {
    expect(usdFlipChanges("≈ $1.00", "≈ $2.00")).toBe(true);
    // A figure from today prints the same at both prices.
    expect(usdFlipChanges("≈ $1.00", "≈ $1.00")).toBe(false);
    // No stored price for the day: nothing to flip from.
    expect(usdFlipChanges(null, "≈ $2.00")).toBe(false);
    // No live price: nothing to flip to.
    expect(usdFlipChanges("≈ $1.00", null)).toBe(false);
  });
});

describe("usdShown", () => {
  it("shows then by default and now only when asked and it differs", () => {
    expect(usdShown("≈ $1.00", "≈ $2.00", false)).toBe("≈ $1.00");
    expect(usdShown("≈ $1.00", "≈ $2.00", true)).toBe("≈ $2.00");
    expect(usdShown("≈ $1.00", null, true)).toBe("≈ $1.00");
  });

  it("never gives a dollar figure to a row that had none", () => {
    expect(usdShown(null, "≈ $2.00", true)).toBeNull();
  });
});

// 2025-03-03 12:00 UTC.
const march = 1_741_003_200;

describe("usdPairAtDay", () => {
  const daily = { "2025-03-03": 20 };

  it("prices at the row's own day and at today's price", () => {
    expect(usdPairAtDay(10_000_000, march, daily, 40, march + 30 * 86_400)).toEqual([
      "≈ $2.00",
      "≈ $4.00",
    ]);
  });

  it("has neither figure without an amount, and no now without a live price", () => {
    expect(usdPairAtDay(null, march, daily, 40, march)).toEqual([null, null]);
    expect(usdPairAtDay(10_000_000, march, daily, null, march + 30 * 86_400)).toEqual([
      "≈ $2.00",
      null,
    ]);
  });
});

describe("priceBasisLabel", () => {
  it("names the day, never a close", () => {
    expect(priceBasisLabel(march, march + 30 * 86_400)).toBe("ZEC price on 3 Mar 2025");
    expect(priceBasisLabel(march, march + 30 * 86_400)).not.toMatch(/close/);
  });

  it("says today's price on the day the live price stands in", () => {
    expect(priceBasisLabel(march, march + 3_600)).toBe("today's ZEC price");
  });

  it("spells September the same on every machine", () => {
    expect(priceBasisLabel(1_757_000_000, 1_800_000_000)).toBe("ZEC price on 4 Sep 2025");
  });
});

describe("usdChipLabel", () => {
  it("names the figure, both visible words and both bases", () => {
    const label = usdChipLabel(
      "fee",
      "then",
      "ZEC price on 3 Mar 2025",
      "today's value of this amount",
    );
    expect(label).toMatch(/^fee /);
    expect(label).toContain("now");
    expect(label).toContain("then");
    expect(label).toContain("ZEC price on 3 Mar 2025");
    expect(label).toContain("today's value of this amount");
  });
});
