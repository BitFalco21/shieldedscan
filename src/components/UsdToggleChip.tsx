import { UsdBasisChip } from "@/components/UsdBasisChip";
import type { UsdToggle } from "@/lib/use-usd-toggle";

export interface UsdToggleChipProps {
  /** From `useUsdToggle`: whether the chip may show and what it shows. */
  toggle: UsdToggle;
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
 * the room applies only while scripting runs.
 */
export function UsdToggleChip({
  toggle,
  subject,
  thenWord,
  thenBasis,
  nowBasis,
}: UsdToggleChipProps) {
  if (toggle.chipShown) {
    return (
      <UsdBasisChip
        now={toggle.showNow}
        onToggle={toggle.toggle}
        subject={subject}
        thenWord={thenWord}
        thenBasis={thenBasis}
        nowBasis={nowBasis}
      />
    );
  }
  return toggle.changes ? (
    // Flex, so the held box is exactly the chip's 18px with no line box around it.
    <span aria-hidden data-usd-chip={thenWord} className="inline-flex" />
  ) : null;
}
