import type { QuantumPart } from "@/domain";

export interface QuantumSupplyBarProps {
  parts: readonly QuantumPart[];
  /** Spoken in place of the drawing: every part with its share. */
  ariaLabel: string;
}

/**
 * The ink of each part, shared with the legend's keys so one finds the other. Green only where the
 * notes are built for recovery; neutral where nothing is planned.
 */
export const QUANTUM_PART_INK: Record<QuantumPart["id"], string> = {
  ironwood: "text-green",
  "orchard-sapling": "text-green-dim",
  sprout: "text-green-faint",
  transparent: "text-edge",
};

/**
 * Circulating supply as one bar. Widths are the exact shares, drawn as SVG attributes rather than
 * inline styles; the figures beside it are the apportioned ones.
 */
export function QuantumSupplyBar({ parts, ariaLabel }: QuantumSupplyBarProps) {
  const total = parts.reduce((sum, p) => sum + p.zat, 0);
  const widths = parts.map((p) => (total > 0 ? (p.zat / total) * 100 : 0));
  const starts = widths.map((_, i) => widths.slice(0, i).reduce((sum, w) => sum + w, 0));
  return (
    <svg
      viewBox="0 0 100 6"
      preserveAspectRatio="none"
      className="h-7 w-full rounded-sm border border-edge-faint"
      role="img"
      aria-label={ariaLabel}
    >
      {parts.map((p, i) => (
        <rect
          key={p.id}
          x={starts[i]}
          width={widths[i]}
          height="6"
          fill="currentColor"
          className={QUANTUM_PART_INK[p.id]}
        />
      ))}
    </svg>
  );
}
