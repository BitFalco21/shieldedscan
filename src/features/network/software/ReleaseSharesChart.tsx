"use client";

import {
  halfwayTimes,
  weeklyReleaseShares,
  type ClientReleaseDay,
  type NodeSoftwareSlug,
} from "@/domain";
import { ChartLegend } from "@/components/ChartLegend";
import { EmptyState } from "@/components/EmptyState";
import { StackedBarChart } from "@/components/StackedBarChart";
import { formatCount, formatSharePct } from "@/lib/format";
import { formatIsoDay } from "./client-format";

export interface ReleaseSharesChartProps {
  slug: NodeSoftwareSlug;
  client: string;
  history: ClientReleaseDay[];
}

/** Newest release strongest; the rest step toward the panel. */
const BAND = ["rel-1", "rel-2", "rel-3", "rel-4", "rel-5", "rel-6"] as const;

/**
 * Each week's share of this client's nodes by release, newest release at the bottom so its climb
 * sits on the baseline. Shares, not counts: a count moves with our crawler's reach, a share of the
 * nodes it reached holds steadier. Beneath, how long the newest releases took to reach half.
 */
export function ReleaseSharesChart({ slug, client, history }: ReleaseSharesChartProps) {
  const { groups, weeks } = weeklyReleaseShares(history);
  const halves = halfwayTimes(history, 2);
  if (weeks.length < 2) {
    return <EmptyState inset>The crawler has not recorded two weeks of releases yet.</EmptyState>;
  }
  const series = groups.map((g, k) => ({
    key: g.key,
    label: g.label,
    colorClass: BAND[Math.min(k, BAND.length - 1)]!,
    values: weeks.map((w) => (w.shares[k] ?? 0) * 100),
  }));
  return (
    <div className={`rel-tone-${slug}`}>
      <StackedBarChart
        series={series}
        labels={weeks.map((w) => formatIsoDay(w.day))}
        ariaLabel={`Weekly share of ${client} nodes by release, ${formatIsoDay(weeks[0]!.day)} to ${formatIsoDay(weeks.at(-1)!.day)}`}
        formatValue={(v) => formatSharePct(v)}
        formatTick={(v) => `${Math.round(v)}%`}
        totalLabel="All releases"
        contextRows={[{ name: "Nodes", values: weeks.map((w) => formatCount(w.nodes)) }]}
      />
      <ChartLegend
        items={series.map((s) => ({ label: s.label, className: s.colorClass, mark: "bar" }))}
      />
      {halves.length > 0 ? (
        <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-xs">
          {halves.map((h) => (
            <div key={h.version} className="contents">
              <dt className="text-ink-dim">
                {client} {h.version} ·{" "}
                {h.firstSeen === history[0]?.day
                  ? `already out when our record began (${formatIsoDay(h.firstSeen)})`
                  : `first seen ${formatIsoDay(h.firstSeen)}`}{" "}
                to half of its nodes
              </dt>
              <dd className="text-right text-ink tabular-nums">
                {h.days === null ? "not yet" : `${h.days} ${h.days === 1 ? "day" : "days"}`}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
