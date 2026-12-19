"use client";

import type { QuantumPqGrain, QuantumPqPoint } from "@/domain";
import { MultiLineChart } from "@/components/MultiLineChart";
import { formatCount } from "@/lib/format";
import { useElementWidth } from "@/lib/use-element-width";
import { formatZec2, pqStepLabel } from "./quantum-chain-format";

export interface PostQuantumChartProps {
  points: readonly QuantumPqPoint[];
  grain: QuantumPqGrain;
  /** The tip's time: the last bucket is still open and closes here. */
  until: number;
}

/**
 * ZEC in post-quantum coins at the close of each hour since NU8 (each day once NU8 is two weeks
 * old), as steps on a zero-based axis: a balance holds until a block moves it.
 */
export function PostQuantumChart({ points, grain, until }: PostQuantumChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  // Each step is labelled by when its balance was read, never by its bucket's start, which for
  // the first one falls before NU8 activated.
  const labels = points.map((p) => pqStepLabel(p.at, grain, until));
  return (
    <div ref={ref}>
      <MultiLineChart
        labels={labels.map((l) => l.axis)}
        readoutLabels={labels.map((l) => l.readout)}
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
