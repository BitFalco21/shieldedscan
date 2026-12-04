import { usdChipLabel } from "@/lib/usd-then-now";

export interface UsdBasisChipProps {
  /** True while the figure it controls shows today's value. */
  now: boolean;
  onToggle: () => void;
  /** Which figure it flips, for its spoken name: "fee", "public value", "fee column". */
  subject: string;
  /** The word for the original figure: "then", or "at swap" for a venue's figure. */
  thenWord: string;
  /** What the original figure is priced at, e.g. "ZEC price on 3 Mar 2025". */
  thenBasis: string;
  /** What the flipped figure is, e.g. "today's value of this amount". */
  nowBasis: string;
  /** Layout only: the gap after the figure it follows. */
  className?: string;
}

/**
 * The small toggle after a dollar figure. Its visible word says which figure is showing; its
 * title says what that figure is priced at, and its spoken name names the figure and both bases.
 * In the "now" state it takes the accent, so a figure that is no longer the page's default stands
 * out. Not selectable, so copying a figure never picks up the chip's word.
 *
 * Rendered only by `UsdThenNow`, `UsdColumnChip` and `UsdToggleChip`, which decide when it may
 * appear.
 */
export function UsdBasisChip({
  now,
  onToggle,
  subject,
  thenWord,
  thenBasis,
  nowBasis,
  className,
}: UsdBasisChipProps) {
  return (
    <button
      type="button"
      aria-pressed={now}
      aria-label={usdChipLabel(subject, thenWord, thenBasis, nowBasis)}
      title={now ? nowBasis : thenBasis}
      onClick={onToggle}
      className={[
        "inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded-sm border px-1 align-middle font-mono text-[10px] leading-none tracking-normal whitespace-nowrap normal-case select-none",
        now ? "border-green text-green" : "border-edge text-ink-dim hover:text-ink",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Two opposed arrows, drawn: it never depends on a glyph the font may lack. */}
      <svg
        aria-hidden
        viewBox="0 0 12 12"
        className="h-2.5 w-2.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M2 4h7.5M7.5 2l2 2-2 2M10 8H2.5M4.5 6l-2 2 2 2" />
      </svg>
      {now ? "now" : thenWord}
    </button>
  );
}
