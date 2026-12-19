import type { QuantumKeyPartId } from "@/domain";
import { KEY_PART_INK } from "./quantum-chain-format";

export interface KeySwatchProps {
  id: QuantumKeyPartId;
}

/** The small square beside a table row, drawn in its segment's ink. */
export function KeySwatch({ id }: KeySwatchProps) {
  const ink = KEY_PART_INK[id];
  return (
    <svg viewBox="0 0 10 10" className="size-2.5 shrink-0" aria-hidden="true">
      <rect
        x="0.5"
        y="0.5"
        width="9"
        height="9"
        className={`${ink.fill} ${ink.stroke ?? ""}`.trim()}
        fillOpacity={ink.opacity}
      />
    </svg>
  );
}
