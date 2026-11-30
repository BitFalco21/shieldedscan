import { markShares, type MarkCounts } from "@/domain";

export interface MarkSplitProps {
  counts: MarkCounts;
}

const pct = (f: number) => `${(f * 100).toFixed(2)}%`;

/**
 * One row of blocks split by coinbase mark: Zakura, then Zebra, then no mark, each an SVG rect
 * whose `x` and `width` attributes are its share, so `src/` keeps its no-inline-style rule. The
 * label names all three shares, so the bar carries nothing a screen reader misses.
 */
export function MarkSplit({ counts }: MarkSplitProps) {
  const s = markShares(counts);
  if (s === null) return <span className="mark-split" aria-hidden />;
  const label = `${Math.round(s.zakura * 100)}% Zakura, ${Math.round(s.zebra * 100)}% Zebra, ${Math.round(s.none * 100)}% no mark`;
  return (
    <svg className="mark-split" width="100%" height={10} role="img" aria-label={label}>
      <rect className="mark-zakura" x="0" y="0" width={pct(s.zakura)} height="100%" />
      <rect className="mark-zebra" x={pct(s.zakura)} y="0" width={pct(s.zebra)} height="100%" />
      <rect
        className="mark-none"
        x={pct(s.zakura + s.zebra)}
        y="0"
        width={pct(s.none)}
        height="100%"
      />
    </svg>
  );
}
