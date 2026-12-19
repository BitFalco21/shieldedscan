"use client";

import type { QuantumPqGrain, QuantumPqPoint } from "@/domain";
import { MultiLineChart } from "@/components/MultiLineChart";
import { formatCount } from "@/lib/format";
import { useElementWidth } from "@/lib/use-element-width";
import { formatZec2 } from "./quantum-chain-format";
import { formatDayShort } from "./quantum-format";

export interface PostQuantumChartProps {
  points: readonly QuantumPqPoint[];
  grain: QuantumPqGrain;
}

const hourLabel = (at: number) =>
  `${new Date(at * 1000).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })} ${String(new Date(at * 1000).getUTCHours()).padStart(2, "0")}:00`;

/**
 * ZEC in post-quantum coins at the close of each hour since NU8 (each day once NU8 is two weeks
 * old), as steps on a zero-based axis: a balance holds until a block moves it.
 */
export function PostQuantumChart({ points, grain }: PostQuantumChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const label = grain === "hour" ? hourLabel : formatDayShort;
  return (
    <div ref={ref}>
      <MultiLineChart
        labels={points.map((p) => label(p.at))}
        readoutLabels={points.map((p) =>
          grain === "hour" ? `${hourLabel(p.at)} UTC` : `close of ${formatDayShort(p.at)}`,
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
