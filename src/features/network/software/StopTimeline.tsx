"use client";

import { useElementWidth } from "@/lib/use-element-width";
import { formatCount } from "@/lib/format";
import { formatDayMonth } from "./client-format";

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
  /** The read's instant, unix seconds: "today" on the axis. */
  asOf: number;
}

const DAY = 86_400;
const PAD = 8;
const AXIS_Y = 16;
const ROW = 17;
const FONT = 11;
/** JetBrains Mono's advance at 11px, for keeping a label inside the frame. */
const CHAR_W = FONT * 0.6;

/**
 * The stop heights still ahead, on a line of days from today. Drawn at the width it renders at, so
 * the text stays 11px on a phone; every label has a row of its own, so two stops a day apart never
 * print over each other. Dates are estimates, and each label says so.
 */
export function StopTimeline({ stops, asOf }: StopTimelineProps) {
  const [measure, measured] = useElementWidth<HTMLDivElement>();
  const width = measured ?? 640;
  if (stops.length === 0) return <div ref={measure} />;
  const days = Math.max(1, Math.ceil(Math.max(...stops.map((s) => s.inSeconds)) / DAY));
  const x = (seconds: number) => PAD + (seconds / (days * DAY)) * (width - 2 * PAD);
  const height = AXIS_Y + 10 + (stops.length + 1) * ROW;
  const place = (at: number, text: string) => {
    const w = text.length * CHAR_W;
    return at + w > width - PAD
      ? { x: Math.max(PAD + w, Math.min(at, width - PAD)), anchor: "end" as const }
      : { x: at, anchor: "start" as const };
  };
  const rows = [
    { at: x(0), text: `today · ${formatDayMonth(asOf)}`, tone: "today" as const },
    ...stops.map((s) => ({
      at: x(s.inSeconds),
      text: `${formatCount(s.nodes)} · ${s.label} · est. ${formatDayMonth(asOf + s.inSeconds)}`,
      tone: s.tone,
    })),
  ];
  return (
    <div ref={measure} className="stop-timeline my-3 min-w-0">
      <svg
        width="100%"
        height={height}
        role="img"
        aria-label={`Stop heights from today: ${stops
          .map(
            (s) =>
              `${s.label} at block ${formatCount(s.stopHeight)}, est. ${formatDayMonth(asOf + s.inSeconds)}`,
          )
          .join("; ")}`}
      >
        <line className="tl-axis" x1={PAD} x2={width - PAD} y1={AXIS_Y} y2={AXIS_Y} />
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
        {rows.map((r, i) => {
          const p = place(r.at, r.text);
          return (
            <text
              key={r.text}
              x={p.x}
              y={AXIS_Y + 10 + (i + 1) * ROW - 4}
              textAnchor={p.anchor}
              fontSize={FONT}
              className={r.tone === "today" ? "" : r.tone === "latest" ? "tl-latest" : "tl-soon"}
            >
              {r.text}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
