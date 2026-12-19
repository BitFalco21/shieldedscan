import type { QuantumKeyPartShown } from "@/domain";
import { KEY_PART_INK, KEY_PART_LABEL, formatHundredths } from "./quantum-chain-format";

export interface KeySplitBarProps {
  parts: readonly QuantumKeyPartShown[];
}

const W = 1000;
/** A part holding something is never drawn narrower than this (0.2% of the bar). */
const FLOOR = 2;

/**
 * The transparent pool as one bar, in the table's order and inks. Widths are the parts' shares;
 * a part holding something keeps a sliver so it is not drawn as nothing. SVG `width` attributes
 * carry the geometry, so no inline style is needed.
 */
export function KeySplitBar({ parts }: KeySplitBarProps) {
  const total = parts.reduce((s, p) => s + p.zat, 0);
  if (total <= 0) return null;
  const widths = parts.map((p) => (p.zat > 0 ? Math.max(FLOOR, (p.zat / total) * W) : 0));
  const scale = W / widths.reduce((s, w) => s + w, 0);
  const scaled = widths.map((w) => w * scale);
  const starts = scaled.map((_, i) => scaled.slice(0, i).reduce((s, w) => s + w, 0));
  return (
    <svg
      viewBox={`0 0 ${W} 20`}
      preserveAspectRatio="none"
      className="block h-3 w-full"
      role="img"
      aria-label={parts
        .map((p) => `${KEY_PART_LABEL[p.id]} ${formatHundredths(p.hundredths, p.zat)}`)
        .join(", ")}
    >
      {parts.map((p, i) => {
        const ink = KEY_PART_INK[p.id];
        return (
          <rect
            key={p.id}
            x={starts[i]}
            y={ink.stroke ? 1 : 0}
            width={scaled[i]}
            height={ink.stroke ? 18 : 20}
            className={`${ink.fill} ${ink.stroke ?? ""}`.trim()}
            fillOpacity={ink.opacity}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}
