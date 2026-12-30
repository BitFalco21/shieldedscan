import { DAY_SECONDS } from "@/domain/time";
import type { ParsedWindow } from "./params";

/**
 * The start (unix seconds) of every UTC day or month the window touches, oldest first; empty for
 * `none`. Months start at the window's own month even when `from` is mid-month, matching how the
 * day matviews' `date_trunc('month', …)` keys them.
 */
export function bucketStarts(w: ParsedWindow, interval: string): number[] {
  if (interval === "day") {
    const out: number[] = [];
    for (let ts = w.fromTimestamp; ts < w.toTimestamp; ts += DAY_SECONDS) out.push(ts);
    return out;
  }
  if (interval === "month") {
    const out: number[] = [];
    const d = new Date(w.fromTimestamp * 1000);
    let y = d.getUTCFullYear();
    let m = d.getUTCMonth();
    for (;;) {
      const ts = Date.UTC(y, m, 1) / 1000;
      if (ts >= w.toTimestamp) break;
      out.push(ts);
      m += 1;
      if (m === 12) {
        m = 0;
        y += 1;
      }
    }
    return out;
  }
  return [];
}
