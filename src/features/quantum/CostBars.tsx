export interface CostBarsProps {
  /** "Size · median". */
  label: string;
  rows: readonly { name: string; value: number; text: string; emphasis?: boolean }[];
}

const W = 1000;

/**
 * Two medians side by side as bars on one zero-based scale, each with its figure. Widths are SVG
 * attributes, so no inline style; a row with something in it keeps a sliver.
 */
export function CostBars({ label, rows }: CostBarsProps) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <div>
      <h3 className="microlabel text-ink-faint">{label}</h3>
      <dl className="mt-2 space-y-2">
        {rows.map((r) => (
          <div key={r.name} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3">
            <dt className="text-xs text-ink-dim">{r.name}</dt>
            <dd className="flex min-w-0 items-center gap-2.5">
              <svg
                viewBox={`0 0 ${W} 10`}
                preserveAspectRatio="none"
                className="block h-2 min-w-0 flex-1"
                aria-hidden="true"
              >
                <rect
                  width={max > 0 && r.value > 0 ? Math.max(6, (r.value / max) * W) : 0}
                  height="10"
                  className={r.emphasis ? "fill-ink" : "fill-ink-faint"}
                />
              </svg>
              <span className="shrink-0 text-xs text-ink tabular-nums">{r.text}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
