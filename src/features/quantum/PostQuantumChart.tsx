"use client";

import { pqBucketClose, type QuantumPqGrain, type QuantumPqPoint } from "@/domain";
import { MultiLineChart } from "@/components/MultiLineChart";
import { formatCount } from "@/lib/format";
import { useElementWidth } from "@/lib/use-element-width";
import { formatZec2 } from "./quantum-chain-format";
import { formatDayShort } from "./quantum-format";

export interface PostQuantumChartProps {
  points: readonly QuantumPqPoint[];
  grain: QuantumPqGrain;
  /** The tip's time: the last bucket is still open and closes here. */
  until: number;
}

const hourLabel = (at: number) => {
  const d = new Date(at * 1000);
  const day = d.toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
  const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${day} ${hm}`;
};

/**
 * ZEC in post-quantum coins at the close of each hour since NU8 (each day once NU8 is two weeks
 * old), as steps on a zero-based axis: a balance holds until a block moves it.
 */
export function PostQuantumChart({ points, grain, until }: PostQuantumChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  // Each step is labelled by when its balance was read, never by its bucket's start, which for
  // the first one falls before NU8 activated.
  const close = (at: number) => pqBucketClose(at, grain, until);
  const label = (at: number) => (grain === "hour" ? hourLabel(close(at)) : formatDayShort(at));
  return (
    <div ref={ref}>
      <MultiLineChart
        labels={points.map((p) => label(p.at))}
        readoutLabels={points.map((p) =>
          grain === "hour"
            ? `by ${hourLabel(close(p.at))} UTC`
            : `close of ${formatDayShort(p.at)}`,
        )}
        series={[
          {
            name: "In post-quantum coins",
            values: points.map((p) => p.balanceZat / 1e8),
            className: "text-ink",
            step: true,
          },
        ]}
        formatValue={(v) => formatZec2(Math.round(v * 1e8))}
        formatTick={(v) => formatCount(v)}
        renderedWidth={width}
        ariaLabel={`ZEC in post-quantum coins at each ${grain}'s close since NU8`}
      />
    </div>
  );
}
