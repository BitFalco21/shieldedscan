import type { ReactNode } from "react";

export interface CardFigure {
  label: string;
  value: ReactNode;
  sub?: string | null;
}

export interface CardFiguresProps {
  figures: readonly CardFigure[];
}

/**
 * A card's three headline figures: side by side where the card is wide, one a row where it is not.
 * `StatGrid` follows the window, and the bubble is narrow on a wide one.
 */
export function CardFigures({ figures }: CardFiguresProps) {
  return (
    <dl className="grid rounded-md border border-edge-faint @2xl:grid-cols-3">
      {figures.map((f) => (
        <div
          key={f.label}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-edge-faint px-3 py-2 not-first:border-t @2xl:block @2xl:py-3 @2xl:not-first:border-t-0 @2xl:not-first:border-l"
        >
          <dt className="microlabel">{f.label}</dt>
          <dd className="ml-auto min-w-0 font-semibold text-ink-bright tabular-nums @2xl:mt-1.5 @2xl:ml-0 @2xl:text-base">
            {f.value}
          </dd>
          {f.sub != null && <dd className="w-full text-xs text-ink-dim @2xl:mt-1">{f.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
