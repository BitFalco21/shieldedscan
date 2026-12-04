import { useState } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { usdFlipChanges, type UsdPair } from "@/lib/usd-then-now";

/** One then / now toggle over many figures: a list column, or every row's Zcash leg. */
export interface UsdToggle {
  /** Whether any figure would change, hydrated or not: the server's cue to hold the chip's room. */
  changes: boolean;
  /** Whether the chip may show: after hydration, and only while some figure would change. */
  chipShown: boolean;
  /** True while the figures show today's value. Never true while the chip is hidden. */
  showNow: boolean;
  toggle: () => void;
}

/**
 * The state behind a toggle that flips many figures at once. Per page load: nothing is stored.
 *
 * A live feed can leave only figures that would not change; the chip then hides and the figures
 * fall back to their default rather than staying flipped with no visible control. Rows that
 * arrive later follow whatever the toggle shows, because every figure is read through it.
 */
export function useUsdToggle(pairs: readonly UsdPair[]): UsdToggle {
  const hydrated = useHydrated();
  const [pressed, setPressed] = useState(false);
  const changes = pairs.some(([then, now]) => usdFlipChanges(then, now));
  const chipShown = hydrated && changes;
  return {
    changes,
    chipShown,
    showNow: chipShown && pressed,
    toggle: () => setPressed((v) => !v),
  };
}
