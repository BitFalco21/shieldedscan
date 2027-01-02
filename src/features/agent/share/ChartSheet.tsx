import { chartSeries, type PlottedChart } from "@/domain";
import { ChartLegend } from "@/components/ChartLegend";
import { MultiLineChart } from "@/components/MultiLineChart";
import { SHARE_INNER_WIDTH, SHARE_PLOT_PX, ShareFrame } from "@/components/ShareFrame";
import { formatPlotLogTick, formatPlotTick, formatPlotValue } from "@/lib/plot-format";
import { axisLabel, seriesDotted, seriesInks } from "../chart-view";
import { chartWords } from "./sheet-view";

export interface ChartSheetProps {
  chart: PlottedChart;
}

/** The image of a chart in Zeno's answer: the same lines, inks and scale as the answer draws. */
export function ChartSheet({ chart }: ChartSheetProps) {
  const series = chartSeries(chart);
  const unit = series[0]!.unit;
  const inks = seriesInks(series);
  const dotted = seriesDotted(series);
  return (
    <ShareFrame {...chartWords(chart)}>
      <MultiLineChart
        renderedWidth={SHARE_INNER_WIDTH}
        maxHeightPx={SHARE_PLOT_PX}
        labels={chart.timestamps.map((t) => axisLabel(chart.grain, t))}
        series={chart.series.map((s, i) => ({
          name: series[i]!.label,
          values: s.values,
          className: inks[i]!,
          dotted: dotted[i]!,
        }))}
        formatValue={(v) => formatPlotValue(unit, v)}
        formatTick={(v) =>
          chart.scale === "log" ? formatPlotLogTick(unit, v) : formatPlotTick(unit, v)
        }
        ariaLabel=""
        scale={chart.scale}
        fill={chart.type === "area"}
        yMax={series[0]!.yMax}
      />
      <ChartLegend
        items={series.map((s, i) => ({
          label: s.label,
          className: inks[i]!,
          mark: dotted[i] ? "dotted" : chart.type === "area" ? "area" : "line",
        }))}
      />
    </ShareFrame>
  );
}
