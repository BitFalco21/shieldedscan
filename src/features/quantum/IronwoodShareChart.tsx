"use client";

import type { IronwoodSharePoint } from "@/domain";
import { MultiLineChart } from "@/components/MultiLineChart";
import { formatSharePct, formatShareTick } from "@/lib/format";
import { useElementWidth } from "@/lib/use-element-width";
import { formatDayShort } from "./quantum-format";

export interface IronwoodShareChartProps {
  points: readonly IronwoodSharePoint[];
}

/**
 * Ironwood's share of Ironwood + Orchard + Sapling at each day's close. The axis is fixed at 100%:
 * a share has a natural ceiling, and an axis ending at today's high would frame the line against
 * nothing a reader knows.
 */
export function IronwoodShareChart({ points }: IronwoodShareChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const first = points[0];
  const last = points.at(-1);
  const ariaLabel =
    first && last && first.pct !== null && last.pct !== null
      ? `Ironwood's share of spendable shielded value, from ${formatSharePct(first.pct)} at the close of ${formatDayShort(first.timestamp)} to ${formatSharePct(last.pct)} at the close of ${formatDayShort(last.timestamp)}`
      : "Ironwood's share of spendable shielded value at each day's close";
  return (
    <div ref={ref}>
      <MultiLineChart
        labels={points.map((p) => formatDayShort(p.timestamp))}
        series={[
          {
            name: "Ironwood share",
            values: points.map((p) => p.pct),
            className: "text-green",
          },
        ]}
        formatValue={(v) => formatSharePct(v)}
        formatTick={formatShareTick}
        yMax={100}
        fill
        renderedWidth={width}
        ariaLabel={ariaLabel}
      />
    </div>
  );
}
