"use client";

import { keyShareDayPct, type QuantumKeyShareDay } from "@/domain";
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
 * ceiling, and an axis fitted to the line would make a drift of a tenth look like a swing.
 */
export function KeyShareChart({ days }: KeyShareChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  return (
    <div ref={ref}>
      <MultiLineChart
        labels={days.map((d) => dayLabel(d.day))}
        series={[{ name: "Key on chain", values: days.map(keyShareDayPct), className: "text-ink" }]}
        formatValue={(v) => formatSharePct(v, 2)}
        formatTick={formatShareTick}
        yMax={100}
        renderedWidth={width}
        ariaLabel={`Key-on-chain share of transparent ZEC, daily from ${dayLabel(days[0]!.day)}`}
      />
    </div>
  );
}
