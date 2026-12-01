"use client";

import { NU7, type BlockMarks } from "@/domain";
import { ChartLegend } from "@/components/ChartLegend";
import { EmptyState } from "@/components/EmptyState";
import { StackedBarChart } from "@/components/StackedBarChart";
import { formatCount, formatSharePct } from "@/lib/format";
import { formatIsoDay } from "./client-format";

export interface MarkSharesChartProps {
  weeks: BlockMarks["weeks"];
}

/**
 * Each complete week's blocks by coinbase mark, as shares, so the week NU7 tripled the block count
 * (75 s to 25 s blocks) does not read as a change in who built them. The marker sits before the
 * first week whose blocks reach NU7's activation height, read from the data rather than a date.
 */
export function MarkSharesChart({ weeks }: MarkSharesChartProps) {
  if (weeks.length < 2) {
    return <EmptyState inset>Fewer than two complete weeks of blocks are recorded.</EmptyState>;
  }
  const nu7 = NU7.activationHeight.mainnet;
  const at = nu7 === null ? -1 : weeks.findIndex((w) => w.toHeight >= nu7 && w.fromHeight <= nu7);
  const share = (n: number, of: number) => (of === 0 ? 0 : (100 * n) / of);
  const series = [
    {
      key: "zakura",
      label: "🌸 Zakura",
      colorClass: "mark-zakura",
      values: weeks.map((w) => share(w.zakura, w.blocks)),
    },
    {
      key: "zebra",
      label: "🦓 Zebra",
      colorClass: "mark-zebra",
      values: weeks.map((w) => share(w.zebra, w.blocks)),
    },
    {
      key: "none",
      label: "no mark",
      colorClass: "mark-none",
      values: weeks.map((w) => share(w.none, w.blocks)),
    },
  ];
  return (
    <div>
      <StackedBarChart
        series={series}
        labels={weeks.map((w) => formatIsoDay(w.weekStart))}
        readoutLabels={weeks.map((w) => `week of ${formatIsoDay(w.weekStart)}`)}
        ariaLabel={`Weekly share of blocks by coinbase mark, ${formatIsoDay(weeks[0]!.weekStart)} to ${formatIsoDay(weeks.at(-1)!.weekStart)}`}
        formatValue={(v) => formatSharePct(v)}
        formatTick={(v) => `${Math.round(v)}%`}
        marker={at < 0 ? null : { index: at, label: "NU7" }}
        totalLabel="All blocks"
        contextRows={[{ name: "Blocks", values: weeks.map((w) => formatCount(w.blocks)) }]}
      />
      <ChartLegend
        items={series.map((s) => ({ label: s.label, className: s.colorClass, mark: "bar" }))}
      />
    </div>
  );
}
