import { formatCount } from "@/lib/format";
import { formatDayMonth, formatReadInstant } from "./client-format";

export interface TimelineStop {
  stopHeight: number;
  nodes: number;
  /** What stops there: "1.8.x, 1.9.0-rc2". */
  label: string;
  /** Seconds from the read to the stop at the measured pace. */
  inSeconds: number;
  /** `latest` for the newest release's height, `soon` for any before it. */
  tone: "soon" | "latest";
}

export interface StopTimelineProps {
  stops: TimelineStop[];
  /** The read's instant, unix seconds: the axis starts there, never at "today". */
  asOf: number;
}

const DAY = 86_400;
const AXIS_Y = 12;

/**
 * The stop heights still ahead, on a line of days from the read. Positions are percentages, so
 * the line needs no measuring and fits any width from the server render on; the labels are a
 * list beneath it, one row each, so two stops a day apart never print over each other and a
 * phone wraps them instead of clipping. The axis starts at the read, not at "today": the page can
 * be served from a cache a day old, and the start of the line says which instant it counts from.
 */
export function StopTimeline({ stops, asOf }: StopTimelineProps) {
  if (stops.length === 0) return null;
  const days = Math.max(1, Math.ceil(Math.max(...stops.map((s) => s.inSeconds)) / DAY));
  // Two percent in from each end, so the read's dot and the last stop are not cut in half.
  const x = (seconds: number) => `${(2 + (seconds / (days * DAY)) * 96).toFixed(2)}%`;
  return (
    <div className="stop-timeline my-3 min-w-0">
      <svg
        width="100%"
        height={AXIS_Y * 2}
        role="img"
        aria-label={`Stop heights from our read at ${formatReadInstant(asOf)}: ${stops
          .map(
            (s) =>
              `${s.label} at block ${formatCount(s.stopHeight)}, est. ${formatDayMonth(asOf + s.inSeconds)}`,
          )
          .join("; ")}`}
      >
        <line className="tl-axis" x1="2%" x2="98%" y1={AXIS_Y} y2={AXIS_Y} />
        {Array.from({ length: days + 1 }, (_, d) => (
          <line
            key={d}
            className="tl-tick"
            x1={x(d * DAY)}
            x2={x(d * DAY)}
            y1={AXIS_Y - 3}
            y2={AXIS_Y + 3}
          />
        ))}
        <circle className="tl-today" cx={x(0)} cy={AXIS_Y} r={4} />
        {stops.map((s) => (
          <line
            key={s.stopHeight}
            className={s.tone === "latest" ? "tl-latest" : "tl-soon"}
            x1={x(s.inSeconds)}
            x2={x(s.inSeconds)}
            y1={AXIS_Y - 9}
            y2={AXIS_Y + 9}
            strokeWidth={2}
          />
        ))}
      </svg>
      <ol className="mt-1 grid gap-0.5 text-xs tabular-nums">
        <li className="text-ink-dim">read {formatReadInstant(asOf)}</li>
        {stops.map((s) => (
          <li key={s.stopHeight} className={s.tone === "latest" ? "text-ink-bright" : "text-warn"}>
            {formatCount(s.nodes)} · {s.label} · block {formatCount(s.stopHeight)} · est.{" "}
            {formatDayMonth(asOf + s.inSeconds)}
          </li>
        ))}
      </ol>
    </div>
  );
}
