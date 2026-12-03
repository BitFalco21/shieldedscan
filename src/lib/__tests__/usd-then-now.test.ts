import { describe, expect, it } from "vitest";
import { priceBasisLabel, usdChipLabel, usdFlipChanges, usdShown } from "@/lib/usd-then-now";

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

describe("priceBasisLabel", () => {
  // 2025-03-03 12:00 UTC.
  const march = 1_741_003_200;

  it("names the day, never a close", () => {
    expect(priceBasisLabel(march, march + 30 * 86_400)).toBe("ZEC price on 3 Mar 2025");
    expect(priceBasisLabel(march, null)).not.toMatch(/close/);
  });

  it("says today's price for a figure from today", () => {
    expect(priceBasisLabel(march, march + 3_600)).toBe("today's ZEC price");
  });

  it("spells September the same on every machine", () => {
    expect(priceBasisLabel(1_757_000_000, null)).toBe("ZEC price on 4 Sep 2025");
  });
});

describe("usdChipLabel", () => {
  it("carries both visible words and both bases, so it is true pressed or not", () => {
    const label = usdChipLabel("then", "ZEC price on 3 Mar 2025", "today's value of this amount");
    expect(label).toContain("now");
    expect(label).toContain("then");
    expect(label).toContain("ZEC price on 3 Mar 2025");
    expect(label).toContain("today's value of this amount");
  });
});
