import type { CardFigure } from "../CardFigures";

export interface SheetFiguresProps {
  figures: readonly CardFigure[];
}

/** An image's headline figures, one a line: an exact amount is too long to stand three abreast. */
export function SheetFigures({ figures }: SheetFiguresProps) {
  return (
    <div className="rounded-md border border-edge-faint px-4">
      {figures.map((f) => (
        <div key={f.label} className="border-b border-edge-faint py-2.5 last:border-0">
          <div className="flex items-baseline justify-between gap-4">
            <span className="microlabel">{f.label}</span>
            <span className="text-[17px] font-bold whitespace-nowrap text-ink-bright">
              {f.value}
            </span>
          </div>
          {f.sub != null && <p className="text-right text-[12px] text-ink-dim">{f.sub}</p>}
        </div>
      ))}
    </div>
  );
}
