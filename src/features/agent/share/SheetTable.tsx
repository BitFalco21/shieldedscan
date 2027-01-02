import type { ReactNode } from "react";

export interface SheetTableRow {
  key: string;
  cells: ReactNode[];
  /** A line that adds up others or names no one, set back from the named ones. */
  quiet?: boolean;
}

export interface SheetTableProps {
  columns: string[];
  rows: SheetTableRow[];
  /** The grid's column template, a Tailwind class. */
  template: string;
}

/** An image's table: the first column reads from the left, the others line up on the right. */
export function SheetTable({ columns, rows, template }: SheetTableProps) {
  const line = `grid items-center gap-3 ${template}`;
  const align = (i: number) => (i === 0 ? "" : "text-right");
  return (
    <div>
      <div className={`${line} border-b border-edge pb-1`}>
        {columns.map((c, i) => (
          <span key={i} className={`microlabel ${align(i)}`}>
            {c}
          </span>
        ))}
      </div>
      {rows.map((r) => (
        <div
          key={r.key}
          className={`${line} border-b border-edge-faint py-[7px] text-[15px] whitespace-nowrap tabular-nums last:border-0 ${
            r.quiet ? "text-ink-dim" : "text-ink-bright"
          }`}
        >
          {r.cells.map((cell, i) => (
            <span
              key={i}
              className={`${align(i)} ${i === 0 && !r.quiet ? "flex items-center gap-2 font-bold" : ""}`}
            >
              {cell}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
