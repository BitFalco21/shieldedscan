import { useState, type ReactNode } from "react";
import type { TableColumn } from "@/components/DataTable";
import { UsdColumnChip } from "@/components/UsdColumnChip";
import { useHydrated } from "@/lib/use-hydrated";
import { NOW_BASIS, usdFlipChanges, usdShown, type UsdPair } from "@/lib/usd-then-now";

export interface UsdColumn {
  /** The table's columns, with the chip on the priced one once it may appear. */
  columns: TableColumn[];
  /** One row's dollar figure as the column currently shows it; null when the row has none. */
  figure: (pair: UsdPair) => ReactNode;
}

/**
 * The column variant of the then / now toggle: one chip in the header of the column labelled
 * `label`, flipping that column only. Per page load: nothing is stored.
 *
 * Until hydration, and whenever no row would change, the columns are returned as given and every
 * figure renders as it always has, so the server markup is unchanged. A live feed can leave only
 * rows from today; the chip then hides and the column falls back to its default rather than
 * staying flipped with no visible control.
 *
 * A flipped figure takes the accent and says what it is in its title, so a screenshot of one row
 * cannot pass today's value off as the day's.
 */
export function useUsdColumn(
  columns: TableColumn[],
  label: string,
  pairs: readonly UsdPair[],
): UsdColumn {
  const hydrated = useHydrated();
  const [pressed, setPressed] = useState(false);
  const chipShown = hydrated && pairs.some(([then, now]) => usdFlipChanges(then, now));
  const showNow = chipShown && pressed;
  return {
    columns: chipShown
      ? columns.map((column) =>
          column.label === label
            ? {
                ...column,
                // The header keeps its plain name; the chip carries its own.
                name: label,
                control: (
                  <UsdColumnChip
                    subject={`${label.toLowerCase()} column`}
                    now={showNow}
                    onToggle={() => setPressed((v) => !v)}
                  />
                ),
              }
            : column,
        )
      : columns,
    figure: ([then, now]) => {
      const shown = usdShown(then, now, showNow);
      if (shown === null) return null;
      return shown !== then ? (
        <span className="ml-1 text-green" title={NOW_BASIS}>
          {shown}
        </span>
      ) : (
        <span className="ml-1 text-ink-faint">{then}</span>
      );
    },
  };
}
