import type { ReactNode } from "react";
import type { TableColumn } from "@/components/DataTable";
import { UsdColumnChip } from "@/components/UsdColumnChip";
import { useUsdToggle } from "@/lib/use-usd-toggle";
import { NOW_BASIS, usdShown, type UsdPair } from "@/lib/usd-then-now";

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
 * figure renders as it always has, so the server markup is unchanged. The state is
 * `useUsdToggle`'s, so a live feed's rows follow it and a column left with nothing to flip falls
 * back to its default.
 *
 * A flipped figure takes the accent and says what it is in its title, so a screenshot of one row
 * cannot pass today's value off as the day's.
 */
export function useUsdColumn(
  columns: TableColumn[],
  label: string,
  pairs: readonly UsdPair[],
): UsdColumn {
  const { chipShown, showNow, toggle } = useUsdToggle(pairs);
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
                    onToggle={toggle}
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
