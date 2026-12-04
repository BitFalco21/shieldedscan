import { UsdBasisChip } from "@/components/UsdBasisChip";
import type { UsdToggle } from "@/lib/use-usd-toggle";

export interface UsdToggleChipProps {
  /** From `useUsdToggle`: whether the chip may show and what it shows. */
  toggle: UsdToggle;
  /**
   * A visible micro-label before the chip, as `FilterChips` carries one: a chip standing alone
   * near a filter row would otherwise read as that filter's state. The chip's spoken name already
   * says what it flips, so the label is not read out twice.
   */
  label: string;
  /** Which figures it flips, for its spoken name: "Zcash-side values". */
  subject: string;
  /** The word for the original figures, e.g. "at swap". */
  thenWord: string;
  thenBasis: string;
  nowBasis: string;
}

/**
 * A then / now chip that stands on its own, above a list, rather than after one figure or in a
 * column header. After hydration it is the shared `UsdBasisChip`; before it, when the chip will
 * appear, an empty box of the chip's size holds its room (`data-usd-chip`, `components.css`), so
 * nothing below moves when it lands. A reader without JavaScript gets neither: the rule holding
 * the room applies only while scripting runs, and the caller drops the row around it.
 */
export function UsdToggleChip({
  toggle,
  label,
  subject,
  thenWord,
  thenBasis,
  nowBasis,
}: UsdToggleChipProps) {
  if (!toggle.changes) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="microlabel text-ink-faint">
        {label}
      </span>
      {toggle.chipShown ? (
        <UsdBasisChip
          now={toggle.showNow}
          onToggle={toggle.toggle}
          subject={subject}
          thenWord={thenWord}
          thenBasis={thenBasis}
          nowBasis={nowBasis}
        />
      ) : (
        // Flex, so the held box is exactly the chip's 18px with no line box around it. The
        // reserve rule's own left margin is cancelled: the gap above already spaces it.
        <span aria-hidden data-usd-chip={thenWord} className="-ml-1.5 inline-flex" />
      )}
    </span>
  );
}
