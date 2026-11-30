"use client";

import { WOKEN_BANDS, type WokenPoint } from "@/domain/awakenings";
import { ChartLegend } from "@/components/ChartLegend";
import { StackedBarChart } from "@/components/StackedBarChart";
import { AGE_BAND_CLASS } from "@/features/charts/coin-age-series";
import { formatZecAmount, formatZecTick } from "@/lib/format";

export interface AwakeningsChartProps {
  points: WokenPoint[];
  interval: "day" | "month";
}

/** The oldest band at the bottom, as on the coin-age chart, on the flat baseline where it reads. */
const STACK = [...WOKEN_BANDS].reverse();

/** A period the window cuts, said in its readout: its bar covers part of it. */
function cut(p: WokenPoint): string {
  const parts = [p.from && `from ${p.from}`, p.through && `to ${p.through}`].filter(Boolean);
  return parts.length === 0 ? "" : `, ${parts.join(" ")}`;
}

/** Old coins spent per day or month, stacked by how old they were, in the coin-age colours. */
export function AwakeningsChart({ points, interval }: AwakeningsChartProps) {
  if (points.length === 0) return <p className="text-sm text-ink-faint">Nothing counted yet.</p>;
  const series = STACK.map((b) => ({
    key: b.key,
    label: b.label,
    colorClass: AGE_BAND_CLASS[b.key],
    values: points.map((p) => p.bands.find((x) => x.key === b.key)?.valueZat ?? 0),
  }));
  const label = (p: WokenPoint) =>
    interval === "month" ? p.periodStart.slice(0, 7) : p.periodStart.slice(5);
  const last = points.length - 1;
  return (
    <div>
      <StackedBarChart
        series={series}
        labels={points.map(label)}
        readoutLabels={points.map(
          (p) => `${interval === "month" ? p.periodStart.slice(0, 7) : p.periodStart}${cut(p)}`,
        )}
        ariaLabel={`Transparent ZEC spent a year or more after it was created, per ${interval}, by age`}
        formatValue={(zat) => `${formatZecAmount(zat)} ZEC`}
        formatTick={formatZecTick}
        partial={
          points[last]?.through === undefined
            ? null
            : { index: last, note: `to ${points[last]!.through!.slice(5)}` }
        }
      />
      <ChartLegend
        items={[...WOKEN_BANDS].map((b) => ({
          label: b.label,
          className: AGE_BAND_CLASS[b.key],
          mark: "bar" as const,
        }))}
      />
    </div>
  );
}
