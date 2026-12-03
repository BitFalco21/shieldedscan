import { formatCount, formatZecBalance } from "@/lib/format";
import { phoneZec } from "./flow-copy";

export interface ZecFigureProps {
  zat: number;
  /** Prefix a sign: + for a gain, − for a loss, none for zero. */
  signed?: boolean;
}

/**
 * An exchange table's ZEC figure: compact on a phone, whole coins from `sm` and real precision
 * below one ZEC, so a small change never reads as a rounded zero. The exact amount is in the title.
 */
export function ZecFigure({ zat, signed = false }: ZecFigureProps) {
  const sign = signed && zat !== 0 ? (zat > 0 ? "+" : "−") : "";
  const abs = Math.abs(zat);
  const wide = formatZecBalance(abs);
  return (
    <span title={`${formatCount(zat)} zatoshi`}>
      <span className="sm:hidden">{`${sign}${phoneZec(abs)}`}</span>
      <span className="hidden sm:inline">{`${sign}${wide}`}</span>
    </span>
  );
}
