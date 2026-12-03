import { useState } from "react";
import { useHydrated } from "@/lib/use-hydrated";
import { usdFlipChanges } from "@/lib/usd-then-now";

/** One row's two figures, formatted alike: `[then, now]`, either null when absent. */
export type UsdPair = readonly [then: string | null, now: string | null];

export interface UsdColumn {
  /** Whether the header may carry the chip: after hydration, and only if some row would change. */
  chipShown: boolean;
  /** Whether the column's cells show today's values. Never true while the chip is hidden. */
  showNow: boolean;
  toggle: () => void;
}

/**
 * The state behind a column's then / now chip, per column and per page load: nothing is stored.
 * A live feed can leave only rows from today; the chip then hides and the column falls back to
 * its default rather than staying flipped with no visible control.
 */
export function useUsdColumn(pairs: readonly UsdPair[]): UsdColumn {
  const hydrated = useHydrated();
  const [pressed, setPressed] = useState(false);
  const chipShown = hydrated && pairs.some(([then, now]) => usdFlipChanges(then, now));
  return {
    chipShown,
    showNow: chipShown && pressed,
    toggle: () => setPressed((v) => !v),
  };
}
