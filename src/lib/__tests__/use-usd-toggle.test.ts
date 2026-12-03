import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useUsdToggle } from "../use-usd-toggle";
import type { UsdPair } from "../usd-then-now";

const changing: UsdPair = ["$1.00", "$2.00"];
const same: UsdPair = ["$1.00", "$1.00"];
const unpriced: UsdPair = ["$1.00", null];

describe("useUsdToggle", () => {
  it("starts on the original figures", () => {
    const { result } = renderHook(() => useUsdToggle([changing]));
    expect(result.current).toMatchObject({ changes: true, chipShown: true, showNow: false });
  });

  it("flips and flips back", () => {
    const { result } = renderHook(() => useUsdToggle([changing]));
    act(() => result.current.toggle());
    expect(result.current.showNow).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.showNow).toBe(false);
  });

  it("hides when no figure would change", () => {
    for (const pairs of [[], [same], [unpriced], [[null, "$2.00"] as UsdPair]]) {
      const { result } = renderHook(() => useUsdToggle(pairs));
      expect(result.current).toMatchObject({ changes: false, chipShown: false, showNow: false });
    }
  });

  it("falls back to the default while hidden, and keeps the choice for when it returns", () => {
    const { result, rerender } = renderHook(({ pairs }) => useUsdToggle(pairs), {
      initialProps: { pairs: [changing] as UsdPair[] },
    });
    act(() => result.current.toggle());
    rerender({ pairs: [same] });
    expect(result.current.showNow).toBe(false);
    rerender({ pairs: [same, changing] });
    expect(result.current.showNow).toBe(true);
  });
});
