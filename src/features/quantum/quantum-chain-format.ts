import { pqBucketClose, type QuantumKeyPartId, type QuantumPqGrain } from "@/domain";
import { formatCount, formatSharePct } from "@/lib/format";
import { coinTicker } from "@/lib/network";
import { formatDayShort } from "./quantum-format";

/** "block 3,693,877 · 19 Dec 2026": where and when a section was read. */
export function readAt(height: number, timestamp: number): string {
  // Non-breaking inside each half, so a narrow header breaks only at the middot.
  return `block\u00a0${formatCount(height)} · ${formatDayShort(timestamp).replace(/ /g, "\u00a0")}`;
}

/** An apportioned share in hundredths: "55.54%", or "<0.01%" for a part that holds something. */
export function formatHundredths(hundredths: number, zat: number): string {
  if (hundredths === 0 && zat > 0) return "<0.01%";
  return `${(hundredths / 100).toFixed(2)}%`;
}

/** "128.94 ZEC": a two-decimal ZEC figure for a balance in the hundreds. */
export function formatZec2(zat: number): string {
  return `${(zat / 1e8).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${coinTicker}`;
}

/** "33× larger" from a size multiple; under 2× says how much larger in percent. */
export function formatMultiple(multiple: number): string {
  return multiple >= 2
    ? `${formatCount(Math.round(multiple))}× larger`
    : `${formatSharePct((multiple - 1) * 100, 0)} larger`;
}

export const KEY_PART_LABEL: Record<QuantumKeyPartId, string> = {
  keyOnChain: "Key on chain (spent before)",
  neverSpent: "Never spent (no spend has shown its key)",
  otherScripts: "Other scripts (key written in the script)",
  postQuantum: "Post-quantum coins",
};

/**
 * Each part's ink: neutral steps, never green (green is the shielded signal) and never red. The
 * post-quantum part is outlined rather than filled. `fill-opacity` carries the step for the
 * scripts part, so no colour outside the tokens is needed.
 */
export const KEY_PART_INK: Record<
  QuantumKeyPartId,
  { fill: string; stroke?: string; opacity?: number }
> = {
  keyOnChain: { fill: "fill-ink" },
  neverSpent: { fill: "fill-ink-faint" },
  otherScripts: { fill: "fill-ink-faint", opacity: 0.35 },
  postQuantum: { fill: "fill-none", stroke: "stroke-ink" },
};

/** "19 Dec 17:06": a UTC day and minute. */
export function formatDayMinute(t: number): string {
  const d = new Date(t * 1000);
  const day = d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
  const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${day} ${hm}`;
}

/**
 * A post-quantum step's axis label and hover line, named by when its balance was read: an hourly
 * step by its close, a daily one by its day, and a bucket still open at the tip by the tip's time,
 * never as a day's close it has not reached.
 */
export function pqStepLabel(
  at: number,
  grain: QuantumPqGrain,
  until: number,
): { axis: string; readout: string } {
  const close = pqBucketClose(at, grain, until);
  const open = close < at + (grain === "hour" ? 3_600 : 86_400);
  if (grain === "hour")
    return { axis: formatDayMinute(close), readout: `by ${formatDayMinute(close)} UTC` };
  return {
    axis: formatDayShort(at),
    readout: open ? `by ${formatDayMinute(close)} UTC` : `close of ${formatDayShort(at)}`,
  };
}
