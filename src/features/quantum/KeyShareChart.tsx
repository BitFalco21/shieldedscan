"use client";

import { keyShareDayPct, keyShareDaysFilled, type QuantumKeyShareDay } from "@/domain";
import { MultiLineChart } from "@/components/MultiLineChart";
import { formatSharePct, formatShareTick } from "@/lib/format";
import { useElementWidth } from "@/lib/use-element-width";
import { formatDayShort } from "./quantum-format";

export interface KeyShareChartProps {
  days: readonly QuantumKeyShareDay[];
}

const dayLabel = (day: string) => formatDayShort(Date.parse(`${day}T00:00:00Z`) / 1000);

/**
 * The key-on-chain share at each recorded day, on a fixed 0–100% axis: a share has a natural
 * ceiling, and an axis fitted to the line would make a drift of a tenth look like a swing. A day
 * with no stored read is a gap, never a line across it, and every recorded day is a dot. Short,
 * because it is a few readings beside a table, not a page's chart.
 */
export function KeyShareChart({ days }: KeyShareChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const filled = keyShareDaysFilled(days);
  return (
    // The box holds the chart's final height from the first paint, so nothing below it moves when
    // the chart measures its width.
    <div ref={ref} className="min-h-[140px]">
      <MultiLineChart
        labels={filled.map((d) => dayLabel(d.day))}
        series={[
          {
            name: "Key on chain",
            values: filled.map((d) => (d.record === null ? null : keyShareDayPct(d.record))),
            className: "text-ink",
          },
        ]}
        formatValue={(v) => formatSharePct(v, 2)}
        formatTick={formatShareTick}
        yMax={100}
        markers
        maxHeightPx={140}
        renderedWidth={width}
        ariaLabel={`Key-on-chain share of transparent ZEC, daily from ${dayLabel(days[0]!.day)}`}
      />
    </div>
  );
}
