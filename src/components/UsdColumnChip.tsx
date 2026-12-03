import { UsdBasisChip } from "@/components/UsdBasisChip";
import { COLUMN_NOW_BASIS, COLUMN_THEN_BASIS } from "@/lib/usd-then-now";

export interface UsdColumnChipProps {
  /** From `useUsdColumn`: true while the column shows today's values. */
  now: boolean;
  onToggle: () => void;
}

/**
 * The column variant of the then / now chip, for a table header. It flips that column only.
 * `useUsdColumn` decides when it may appear; the header gets no control otherwise, so the server
 * renders the header exactly as before.
 */
export function UsdColumnChip({ now, onToggle }: UsdColumnChipProps) {
  return (
    <UsdBasisChip
      now={now}
      onToggle={onToggle}
      thenWord="then"
      thenBasis={COLUMN_THEN_BASIS}
      nowBasis={COLUMN_NOW_BASIS}
    />
  );
}
