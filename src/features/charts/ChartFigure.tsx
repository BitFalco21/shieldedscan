"use client";

import { useState } from "react";
import type { ChartRange, CrossChainProtocol } from "@/domain";
import { EXCHANGES, EXCHANGE_NAMES } from "@/domain";
import {
  feeTotalIsComplete,
  CURRENT_UPGRADE,
  CURRENT_UPGRADE_RELEASES,
  parseChartRange,
  protocolLabel,
  sliceRange,
  sliceTail,
  upgradeMarkers,
  utcDayFromSeconds,
} from "@/domain";
import { ChartLegend } from "@/components/ChartLegend";
import { DataUnavailable } from "@/components/DataUnavailable";
import { EmptyState } from "@/components/EmptyState";
import { FlowBalanceChart } from "@/components/FlowBalanceChart";
import { MultiLineChart } from "@/components/MultiLineChart";
import { PoolAreaChart } from "@/components/PoolAreaChart";
import { RangeToggle } from "@/components/RangeToggle";
import { StackedAreaChart } from "@/components/StackedAreaChart";
import { IssuancePanel } from "@/features/issuance/IssuancePanel";
import { PoolsToMajorityChart } from "@/features/miners/PoolsToMajorityChart";
import { issuanceSnapshot } from "@/features/issuance/issuance-snapshot";
import { readinessChart } from "@/features/network/upgrade/readiness-chart";
import { chainName } from "@/lib/chains";
import { FOLDED_FLOW_CLASS, flowPaletteClass, VENUE_CLASSES } from "@/lib/flow-palette";
import {
  compactCount,
  compactCountTick,
  formatCount,
  formatSharePct,
  formatShareTick,
  formatUsd,
  formatUsdTick,
  formatZec,
  formatZecCompact,
  formatZecVolumeCompact,
  formatZecTick,
  formatZecWhole,
  monthLong,
  monthShort,
} from "@/lib/format";
import { POOL_CLASSES } from "@/lib/pool-palette";
import { EXCHANGE_CLASSES } from "@/lib/exchange-palette";
import { useLegendHighlight } from "@/lib/use-legend-highlight";
import { useQueryParam } from "@/lib/use-query-param";
import { BESIDE_RANKED_LINE, KIND_CLASSES, RANKED_LINES } from "@/lib/ranked-palette";
import type { ChartSlug } from "./catalog";
import { CapableByChainChart } from "./CapableByChainChart";
import { ChartActions } from "./ChartActions";
import type { ChartData } from "./chart-data";
import { chartLegend } from "./chart-legend";
import {
  chartTable,
  FOLDED_KEY,
  nodeBands,
  runningMonth,
  UNRANGED,
  type ChartCell,
  type ChartTable,
} from "./chart-table";
import { BlockArrivalChart } from "./BlockArrivalChart";
import { NodeBandsChart } from "./NodeBandsChart";
import { ageBands, monthStartOf } from "./coin-age-series";
import { OrphanRateChart } from "./OrphanRateChart";
import { RankedBarsChart } from "./RankedBarsChart";
import { poolBands, poolLines } from "./pool-series";

/** An x-axis label: a day for the daily siblings, a short month for the monthly series. */
const axisLabel = (ts: number, daily: boolean) => (daily ? utcDayFromSeconds(ts) : monthShort(ts));

/** A hover-readout label: a day, or a month with its full year, which reads unambiguously alone. */
const readoutLabel = (ts: number, daily: boolean) =>
  daily ? utcDayFromSeconds(ts) : monthLong(ts);

const unavailable = (what: string) => <DataUnavailable what={what} />;

/** What each node-history chart's bands are, and the record it says is missing. */
const NODE_RECORDS = {
  "node-releases": { what: "software release line", unavailable: "The release record" },
  "node-hosting": { what: "hosting network", unavailable: "The hosting record" },
  "node-countries": { what: "country", unavailable: "The country record" },
} as const;

/** One column of a table, as a series' values. */
const column = (t: ChartTable, i: number) => t.rows.map((r) => r[i] ?? null);

/**
 * Each point's notes across the three pools that report a tree, or null where any is missing: a
 * sum short of a pool is not a total.
 */
const noteTreeTotal = (t: ChartTable): (number | null)[] =>
  t.rows.map((r) => {
    const [sapling, orchard, ironwood] = [r[0] ?? null, r[1] ?? null, r[2] ?? null];
    return sapling === null || orchard === null || ironwood === null
      ? null
      : sapling + orchard + ironwood;
  });

/** Axis labels for a table's rows: days, Mondays or short months, by its period. */
const tableLabels = (t: ChartTable) =>
  t.timestamps.map((ts) => (t.period === "month" ? monthShort(ts) : utcDayFromSeconds(ts)));

/** Readout labels: unambiguous on their own, so a month carries its year and a week says so. */
const tableReadout = (t: ChartTable) =>
  t.timestamps.map((ts) =>
    t.period === "month"
      ? monthLong(ts)
      : t.period === "week"
        ? `Week of ${utcDayFromSeconds(ts)}`
        : utcDayFromSeconds(ts),
  );

/**
 * A count's axis labels whole numbers only: an axis tick at "1.5 reorgs" names a quantity that
 * cannot occur. Values a reader hovers are whole already, so the readout is unaffected.
 */
const wholeCount = (v: number) => (Number.isInteger(v) ? formatCount(v) : "");

/** Days in a timestamp's UTC month, to say when a monthly figure is partial. */
const daysInMonth = (ts: number) => {
  const d = new Date(ts * 1000);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
};

export interface ChartFigureProps {
  slug: ChartSlug;
  data: ChartData;
  /**
   * A chart's own page: the range lives in the URL, so a shared link opens on what the sender
   * saw, and the toolbar carries the CSV download and the copy-link button.
   */
  detail?: boolean;
}

/**
 * The renderer half of the catalog: one component per slug, each reusing the exact chart
 * configuration its home page already ships, so /charts and the source page can never show
 * the same series differently.
 *
 * Every chart carries the ALL / 1Y / 180D / 90D / 60D / 30D toggle except the `UNRANGED` ones:
 * `ironwood-balance`, whose whole series is days old, and the monthly or weekly series with no
 * daily sibling, where thirty days would be one or four points. Ranges are windowed client-side from data already on the page;
 * the monthly charts switch to their daily sibling series below ALL, because thirty days
 * of a monthly series is one point. The grain switch is visible in the axis labels, which
 * is deliberate — resampling months into a fake daily line would be fabrication.
 */
export function ChartFigure({ slug, data, detail = false }: ChartFigureProps) {
  const [localRange, setLocalRange] = useState<ChartRange>("all");
  const [urlRange, setUrlRange] = useQueryParam("range");
  // ironwood-balance has no range control: its whole series is narrower than the shortest option.
  const ranged = !UNRANGED.has(slug);
  const range: ChartRange = !ranged
    ? "all"
    : detail
      ? parseChartRange(urlRange ?? undefined)
      : localRange;
  // A legend item previewed or pinned, brought forward on the chart. Only keyed legends set it.
  const highlight = useLegendHighlight();
  const legend = chartLegend(slug);
  const highlightable = legend.some((item) => item.key !== undefined);
  const setRange = (next: ChartRange) =>
    detail ? setUrlRange(next === "all" ? null : next) : setLocalRange(next);

  const toolbar = (
    <div
      className={`mb-3 flex flex-wrap items-center gap-3 ${detail ? "justify-between" : "justify-end"}`}
    >
      {ranged && <RangeToggle value={range} onChange={setRange} />}
      {detail && <ChartActions slug={slug} data={data} range={range} />}
    </div>
  );
  return (
    <div>
      {(ranged || detail) && toolbar}
      <Figure slug={slug} data={data} range={range} highlightKey={highlight.highlighted} />
      <ChartLegend items={legend} highlight={highlightable ? highlight : undefined} />
    </div>
  );
}

export interface FigureProps {
  slug: ChartSlug;
  data: ChartData;
  range: ChartRange;
  highlightKey: string | null;
  /**
   * Set when the figure is drawn for an image: the size of its plot in CSS px. Its text is sized for
   * that width, and only the drawing with its key is shown, since the sheet carries the words.
   */
  image?: { renderedWidth: number; maxHeightPx: number };
}

/** One chart, as its own page and its image both draw it. */
export function Figure({ slug, data, range, highlightKey, image }: FigureProps) {
  const drawn = image ?? {};
  // The monthly charts read their daily sibling for every range short of ALL.
  const daily = range !== "all";
  switch (slug) {
    case "transactions-by-kind": {
      const source = daily ? data.days : data.months;
      if (!source) return unavailable("The monthly activity series");
      const points = sliceRange(source, (p) => p.timestamp, range);
      return (
        <StackedAreaChart
          {...drawn}
          series={[
            {
              key: "transparent",
              label: "Transparent",
              colorClass: "band-transparent",
              values: points.map((p) => p.transparentTxs),
            },
            {
              key: "mixed",
              label: "Mixed",
              colorClass: "band-mixed",
              values: points.map((p) => p.mixedTxs),
            },
            {
              key: "shielded",
              label: "Fully shielded",
              colorClass: "band-shielded",
              values: points.map((p) => p.shieldedTxs),
            },
          ]}
          labels={points.map((p) => axisLabel(p.timestamp, daily))}
          readoutLabels={points.map((p) => readoutLabel(p.timestamp, daily))}
          markers={upgradeMarkers(points)}
          formatValue={compactCount}
          formatTick={compactCountTick}
          ariaLabel={`Transactions per ${daily ? "day" : "month"} by privacy kind`}
        />
      );
    }
    case "pool-balances": {
      const source = daily ? data.days : data.months;
      if (!source) return unavailable("The monthly pool series");
      const points = sliceRange(source, (p) => p.timestamp, range);
      return (
        <StackedAreaChart
          {...drawn}
          series={poolBands({
            sprout: points.map((p) => p.sproutZat),
            sapling: points.map((p) => p.saplingZat),
            orchard: points.map((p) => p.orchardZat),
            ironwood: points.map((p) => p.ironwoodZat),
          })}
          labels={points.map((p) => axisLabel(p.timestamp, daily))}
          readoutLabels={points.map((p) => readoutLabel(p.timestamp, daily))}
          markers={upgradeMarkers(points)}
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          ariaLabel={`Shielded pool balances per ${daily ? "day" : "month"}`}
        />
      );
    }
    case "pool-usage": {
      if (!data.poolUsage) return unavailable("The pool usage series");
      const points = sliceRange(data.poolUsage, (p) => p.timestamp, range);
      if (points.length === 0) return unavailable("The pool usage series");
      // LINES, never a stack: one transaction can carry two pools' bundles, so these four
      // counts do not partition the day's transactions — stacking them would draw a total
      // nobody measured. Same pool ink grammar as pool-balances, so a pool holds its colour
      // across the two charts; `sinceFirstValue` keeps a pool out of the readout before its
      // first use, the pool-balances rule.
      return (
        <MultiLineChart
          {...drawn}
          labels={points.map((p) => utcDayFromSeconds(p.timestamp))}
          series={poolLines({
            sprout: points.map((p) => p.sproutTxs),
            sapling: points.map((p) => p.saplingTxs),
            orchard: points.map((p) => p.orchardTxs),
            ironwood: points.map((p) => p.ironwoodTxs),
          })}
          formatValue={compactCount}
          formatTick={compactCountTick}
          ariaLabel="Transactions touching each shielded pool per day"
        />
      );
    }
    case "pool-migrations": {
      if (!data.poolMigrations) return unavailable("The pool migration series");
      const points = sliceRange(data.poolMigrations, (p) => p.timestamp, range);
      // StackedAreaChart needs two points to draw a band.
      if (points.length < 2) return unavailable("The pool migration series");
      // A STACK, honestly: each migration has exactly one destination pool, so the
      // destination bands partition the day's migrated value — the inverse of pool-usage.
      return (
        <StackedAreaChart
          {...drawn}
          series={poolBands({
            sprout: points.map((p) => p.toSproutZat),
            sapling: points.map((p) => p.toSaplingZat),
            orchard: points.map((p) => p.toOrchardZat),
            ironwood: points.map((p) => p.toIronwoodZat),
          })}
          labels={points.map((p) => utcDayFromSeconds(p.timestamp))}
          readoutLabels={points.map((p) => utcDayFromSeconds(p.timestamp))}
          // No upgrade markers: `upgradeMarkers` places a rule by each point's `topHeight`,
          // and this day-grained series carries no height. Each activation is visible as its
          // pool's band starting, which is the fact a marker would restate.
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          ariaLabel="ZEC migrating between shielded pools per day, by destination pool"
        />
      );
    }
    case "shielding-flow": {
      const source = daily ? data.flowDays : data.flow;
      if (!source) return unavailable("The shielding flow series");
      const points = sliceRange(source, (p) => p.timestamp, range);
      return (
        <FlowBalanceChart
          {...drawn}
          points={points.map((p) => ({
            label: axisLabel(p.timestamp, daily),
            inValue: p.shieldedZat,
            outValue: p.unshieldedZat,
          }))}
          readoutLabels={points.map((p) => readoutLabel(p.timestamp, daily))}
          inLabel="Shielded"
          outLabel="Unshielded"
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          ariaLabel={`ZEC shielded and unshielded per ${daily ? "day" : "month"}, on one scale`}
        />
      );
    }
    case "median-fee": {
      const source = daily ? data.feesDaily : (data.fees?.monthly ?? null);
      if (!source) return unavailable("The fee series");
      const m = sliceRange(source, (p) => p.timestamp, range);
      return (
        <MultiLineChart
          {...drawn}
          labels={m.map((p) => readoutLabel(p.timestamp, daily))}
          series={[
            {
              name: "Fully shielded",
              values: m.map((p) => p.shieldedZat),
              className: KIND_CLASSES.shielded,
            },
            {
              name: "Mixed",
              values: m.map((p) => p.mixedZat),
              className: KIND_CLASSES.mixed,
            },
            {
              name: "Transparent",
              values: m.map((p) => p.transparentZat),
              className: KIND_CLASSES.transparent,
            },
          ]}
          formatValue={formatZec}
          formatTick={formatZecTick}
          ariaLabel={`Median transaction fee per ${daily ? "day" : "month"}, by privacy kind`}
        />
      );
    }
    case "shielded-supply": {
      if (!data.supply) return unavailable("The shielded supply series");
      // One published point per day and no timestamps on it, so the tail IS the window.
      return (
        <PoolAreaChart
          {...drawn}
          points={sliceTail(data.supply, range)}
          formatValue={formatZecWhole}
        />
      );
    }
    case "ironwood-balance": {
      if (!data.ironwood) return unavailable("The Ironwood balance series");
      return (
        <MultiLineChart
          {...drawn}
          labels={data.ironwood.balance.map((p) =>
            new Date(p.timestamp * 1000).toISOString().slice(5, 16).replace("T", " "),
          )}
          series={[
            {
              name: "Pool balance",
              values: data.ironwood.balance.map((p) => p.ironwoodZat),
              className: "text-green",
            },
          ]}
          formatValue={formatZecWhole}
          formatTick={formatZecTick}
          ariaLabel="Ironwood pool balance since activation, hourly"
        />
      );
    }
    case "issuance-vs-nsm": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The NSM series");
      const zec = (v: ChartCell) => (v === null ? "—" : formatZec(v));
      // Log, so removals a few-thousandths the size of issuance still draw as a line.
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          series={[
            { name: "Issued", values: column(t, 0), className: "text-green" },
            { name: "Fees into the NSM", values: column(t, 1), className: "text-series" },
          ]}
          scale="log"
          formatValue={formatZec}
          formatTick={formatZecTick}
          contextRows={[
            { name: "Net of NSM", values: column(t, 2).map(zec) },
            {
              name: "Blocks",
              values: column(t, 3).map((v) => (v === null ? "—" : formatCount(v))),
            },
          ]}
          ariaLabel="ZEC issued per day since NU7, and the fees moved into the NSM, on a log scale"
        />
      );
    }
    case "orchard-migration": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The Orchard migration series");
      const base = data.ironwood?.orchardDrain?.baseOrchardZat ?? null;
      // Two ZEC lines on one scale: what has crossed, and what Orchard still holds. Never a stack:
      // Orchard also shrinks by unshielding, fees and other migrations: the two partition nothing.
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          series={[
            {
              name: "Migrated to Ironwood",
              values: column(t, 0),
              className: POOL_CLASSES.ironwood,
            },
            { name: "Left in Orchard", values: column(t, 1), className: POOL_CLASSES.orchard },
          ]}
          formatValue={formatZecWhole}
          formatTick={formatZecTick}
          contextRows={[
            {
              // The share and its denominator, stated at every point.
              name: "Share migrated",
              values: column(t, 3).map((v) =>
                v === null || base === null
                  ? "—"
                  : `${formatSharePct(v)} of ${formatZecWhole(base)} before NU6.3`,
              ),
            },
          ]}
          ariaLabel="ZEC migrated from Orchard into Ironwood since NU6.3, and Orchard's balance, per day"
        />
      );
    }
    case "price": {
      if (!data.prices) return unavailable("The price series");
      const days = sliceTail(Object.keys(data.prices).sort(), range);
      return (
        <MultiLineChart
          {...drawn}
          labels={days}
          series={[
            {
              name: "ZEC/USD close",
              values: days.map((d) => data.prices![d] ?? null),
              className: "text-green",
            },
          ]}
          formatValue={formatUsd}
          formatTick={formatUsdTick}
          ariaLabel="Daily ZEC price in USD"
        />
      );
    }
    case "difficulty": {
      if (!data.network) return unavailable("The difficulty series");
      const points = sliceRange(data.network, (p) => p.timestamp, range);
      // Not just `!data.network`: a day with no difficulty is a legitimate `null` and the line
      // gaps, but a window where every point is null would draw axes around an empty plot.
      if (!points.some((p) => p.avgDifficulty !== null)) {
        return unavailable("The difficulty series");
      }
      return (
        <MultiLineChart
          {...drawn}
          labels={points.map((p) => utcDayFromSeconds(p.timestamp))}
          series={[
            {
              name: "Difficulty (daily avg)",
              values: points.map((p) => p.avgDifficulty),
              className: "text-green",
            },
          ]}
          formatValue={(v) => v.toLocaleString("en-US", { maximumFractionDigits: 0 })}
          ariaLabel="Daily average mining difficulty"
        />
      );
    }
    case "fee-totals": {
      const series = data.feeTotals;
      if (!series) return unavailable("The fee totals series");
      const source = daily ? series.daily : series.monthly;
      const points = sliceRange(source, (p) => p.timestamp, range);
      return (
        <MultiLineChart
          {...drawn}
          labels={points.map((p) => readoutLabel(p.timestamp, daily))}
          series={[
            {
              name: "Fees paid",
              values: points.map((p) => p.feeZat),
              className: "text-green",
            },
          ]}
          /*
           * The denominator, per point. A block's fee total is legitimately NULL when a
           * transaction in it has an unresolvable input, so an uncovered block drops out of the
           * sum and the line dips without any fall in fee demand. Fees are repaired, not
           * guaranteed, so coverage travels with each point. A context row rather than a series:
           * a block count does not belong on a zatoshi axis.
           */
          contextRows={[
            {
              name: "Blocks",
              // A complete period states its count once; "of" and "partial" appear only when
              // the total rests on fewer blocks than the period holds.
              values: points.map((p) =>
                feeTotalIsComplete(p)
                  ? formatCount(p.blocks)
                  : `${formatCount(p.blocksCovered)} of ${formatCount(p.blocks)} · partial`,
              ),
            },
          ]}
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          ariaLabel={`Total fees paid per ${daily ? "day" : "month"}`}
        />
      );
    }
    case "crosschain-volume": {
      const series = data.crosschainVolume;
      if (!series) return unavailable("The cross-chain volume series");
      const source = daily ? series.daily : series.monthly;
      const points = sliceRange(source, (p) => p.timestamp, range);
      // The same both-directions-one-ruler component the shielding flow uses: the gap
      // between the bars IS the net, which a net-only line would hide entirely.
      return (
        <FlowBalanceChart
          {...drawn}
          points={points.map((p) => ({
            label: axisLabel(p.timestamp, daily),
            inValue: p.inZat,
            outValue: p.outZat,
          }))}
          readoutLabels={points.map((p) => readoutLabel(p.timestamp, daily))}
          // Not "Shielded"/"Unshielded": these are bridge crossings, and the site's own word
          // for the two sides is inbound/outbound (`directionFilterLabel`).
          inLabel="Inbound"
          outLabel="Outbound"
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          ariaLabel={`ZEC arriving on and leaving Zcash per ${daily ? "day" : "month"}, on one scale`}
        />
      );
    }
    case "block-size": {
      if (!data.network) return unavailable("The block size series");
      const points = sliceRange(data.network, (p) => p.timestamp, range);
      // `avgBlockBytes` comes from a NOT NULL column so it is never absent per day, but an
      // empty window still has to be caught here rather than drawing an empty plot.
      if (points.length === 0) return unavailable("The block size series");
      return (
        <MultiLineChart
          {...drawn}
          labels={points.map((p) => utcDayFromSeconds(p.timestamp))}
          series={[
            {
              name: "Avg block size",
              values: points.map((p) => p.avgBlockBytes / 1024),
              className: "text-green",
            },
          ]}
          formatValue={(v) => `${v.toLocaleString("en-US", { maximumFractionDigits: 1 })} kB`}
          formatTick={(v) => `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} kB`}
          ariaLabel="Daily average block size in kilobytes"
        />
      );
    }
    case "privacy-share": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The activity series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          series={[
            { name: "Fully shielded", values: column(t, 0), className: KIND_CLASSES.shielded },
            { name: "Mixed", values: column(t, 1), className: KIND_CLASSES.mixed },
            { name: "Transparent", values: column(t, 2), className: KIND_CLASSES.transparent },
          ]}
          yMax={100}
          formatValue={(v) => formatSharePct(v)}
          formatTick={formatShareTick}
          // The denominator of every share at that point.
          contextRows={[
            {
              name: "Transactions",
              values: column(t, 3).map((v) => (v === null ? "—" : formatCount(v))),
            },
          ]}
          ariaLabel={`Share of transactions per ${t.period} by privacy kind`}
        />
      );
    }
    case "fee-convention": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The fee convention series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          series={[
            { name: "Fully shielded", values: column(t, 0), className: KIND_CLASSES.shielded },
            { name: "Mixed", values: column(t, 1), className: KIND_CLASSES.mixed },
            { name: "Transparent", values: column(t, 2), className: KIND_CLASSES.transparent },
          ]}
          yMax={100}
          formatValue={(v) => formatSharePct(v)}
          formatTick={formatShareTick}
          // What every share rests on, and what could not be checked beside it.
          contextRows={[
            {
              name: "Measured",
              values: column(t, 3).map((v) => (v === null ? "—" : formatCount(v))),
            },
            {
              name: "Unmeasured",
              values: column(t, 4).map((v) => (v === null ? "—" : formatCount(v))),
            },
            // A month short of days still being recomputed says so, rather than reading whole.
            {
              name: "Days",
              values: column(t, 5).map((v) =>
                v === null || v === 0 ? "all" : `${formatCount(v)} pending · partial`,
              ),
            },
          ]}
          ariaLabel={`Share of transactions per ${t.period} that paid exactly 5,000 zatoshis per action, by privacy kind`}
        />
      );
    }
    case "anonymity-set": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The note commitment tree series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          series={[
            {
              name: "Sapling",
              values: column(t, 0),
              className: POOL_CLASSES.sapling,
              omitNullFromReadout: true,
            },
            {
              name: "Orchard",
              values: column(t, 1),
              className: POOL_CLASSES.orchard,
              omitNullFromReadout: true,
            },
            {
              name: "Ironwood",
              values: column(t, 2),
              className: POOL_CLASSES.ironwood,
              omitNullFromReadout: true,
            },
          ]}
          formatValue={compactCount}
          formatTick={compactCountTick}
          // Sprout publishes no tree size, so the total names the three it sums, and a day
          // missing one of them reads unmeasured like any other row.
          total={{
            name: "Total, 3 pools",
            description: "Sapling + Orchard + Ironwood",
            values: noteTreeTotal(t).map((v) => (v === null ? "—" : compactCount(v))),
          }}
          ariaLabel="Notes in each shielded pool's commitment tree, per day"
        />
      );
    }
    case "notes-added": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The note commitment tree series");
      const running = runningMonth(t, data.asOf);
      const readout = tableReadout(t).map((label, i) =>
        i === running?.index ? `${label}, to day ${running.throughDay}` : label,
      );
      // LINES, never a stack: a spend hides only among its own pool's notes, so a total of the
      // three pools would be a crowd no spend hides in.
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={readout}
          series={[
            {
              name: "Sapling",
              values: column(t, 0),
              className: POOL_CLASSES.sapling,
              omitNullFromReadout: true,
            },
            {
              name: "Orchard",
              values: column(t, 1),
              className: POOL_CLASSES.orchard,
              omitNullFromReadout: true,
            },
            {
              name: "Ironwood",
              values: column(t, 2),
              className: POOL_CLASSES.ironwood,
              omitNullFromReadout: true,
            },
          ]}
          formatValue={compactCount}
          formatTick={compactCountTick}
          ariaLabel={`Notes added to each shielded pool's commitment tree, per ${t.period}`}
        />
      );
    }
    case "blocks-per-day": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The blocks per day series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          series={[
            { name: "Blocks", values: column(t, 0), className: "text-green" },
            { name: "Target", values: column(t, 1), className: "text-ink-faint", dashed: true },
          ]}
          formatValue={wholeCount}
          ariaLabel="Blocks mined per day, against the protocol's daily target"
        />
      );
    }
    case "exchange-reserves": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The exchange balances series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          series={EXCHANGES.map((e, i) => ({
            name: EXCHANGE_NAMES[e],
            values: column(t, i),
            className: EXCHANGE_CLASSES[e],
          }))}
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          // An exchange not computed through the day leaves the total unmeasured, never short.
          total={{
            name: "Total",
            values: column(t, EXCHANGES.length + 1).map((total) =>
              total === null ? "—" : formatZecCompact(total),
            ),
          }}
          ariaLabel="Transparent ZEC on each exchange's labelled addresses, per day"
        />
      );
    }
    case "transparent-activity": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.filter((r) => r[0] !== null).length < 2) {
        return unavailable("The transparent activity series");
      }
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          series={[
            {
              name: "Active addresses",
              values: column(t, 0),
              className: KIND_CLASSES.transparent,
            },
          ]}
          formatValue={compactCount}
          formatTick={compactCountTick}
          ariaLabel="Distinct transparent addresses active per day"
        />
      );
    }
    case "upgrade-readiness": {
      if (!data.releases) return unavailable("The release record");
      // Windowed on the same days the table keeps, so the CSV and the lines agree.
      const t = chartTable(slug, data, range);
      const kept = new Set(t?.timestamps.map((ts) => utcDayFromSeconds(ts)) ?? []);
      const { chart } = readinessChart(
        { ...data.releases, history: data.releases.history.filter((d) => kept.has(d.day)) },
        CURRENT_UPGRADE,
        CURRENT_UPGRADE_RELEASES,
      );
      if (!chart) return unavailable("The release record");
      return <MultiLineChart {...drawn} {...chart} />;
    }
    case "miner-concentration": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The mining series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          series={[
            { name: "Largest address", values: column(t, 0), className: RANKED_LINES[0] },
            { name: "Largest 3", values: column(t, 1), className: RANKED_LINES[1] },
            { name: "Largest 10", values: column(t, 2), className: RANKED_LINES[2] },
            {
              name: "Paid to a shielded address",
              values: column(t, 3),
              className: BESIDE_RANKED_LINE,
            },
          ]}
          yMax={100}
          formatValue={(v) => formatSharePct(v)}
          formatTick={formatShareTick}
          contextRows={[
            {
              // The denominator, and whether the month is complete in the index.
              name: "Blocks",
              values: t.rows.map((r, i) => {
                const blocks = r[4] ?? null;
                if (blocks === null) return "—";
                const partial = (r[5] ?? 0) < daysInMonth(t.timestamps[i]!);
                return `${formatCount(blocks)}${partial ? " · partial month" : ""}`;
              }),
            },
          ]}
          ariaLabel="Share of each month's blocks paid to the largest one, three and ten payout addresses, and to a shielded address"
        />
      );
    }
    case "reorgs": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length === 0) return unavailable("The reorg record");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          series={[{ name: "Reorgs", values: column(t, 0), className: "text-series" }]}
          // Each week is a count: a dot per week says so, where a bare line would imply a rate.
          markers
          formatValue={wholeCount}
          contextRows={[
            {
              name: "Deepest",
              values: column(t, 1).map((v) =>
                !v ? "—" : `${formatCount(v)} block${v === 1 ? "" : "s"}`,
              ),
            },
          ]}
          ariaLabel="Reorganisations this explorer's node observed per week"
        />
      );
    }
    case "node-releases":
    case "node-hosting":
    case "node-countries": {
      const bands = nodeBands(slug, data, range);
      const record = NODE_RECORDS[slug];
      const loaded = slug === "node-hosting" ? data.hosting : data.countries;
      // A record that loaded with no day is not an outage: the crawler has not written one yet.
      if (slug !== "node-releases" && loaded?.recordingSince === null) {
        return <EmptyState inset>No day recorded yet.</EmptyState>;
      }
      if (!bands || bands.days.length === 0) return unavailable(record.unavailable);
      return (
        <NodeBandsChart
          {...drawn}
          bands={bands}
          what={record.what}
          recordingSince={
            slug === "node-releases"
              ? (data.releases?.history[0]?.day ?? null)
              : (loaded?.recordingSince ?? null)
          }
        />
      );
    }
    case "block-arrival-age": {
      const t = chartTable(slug, data, range);
      if (!data.blockArrival || !t || t.rows.filter((r) => r[0] !== null).length < 2) {
        return unavailable("Block age on arrival");
      }
      return <BlockArrivalChart {...drawn} series={data.blockArrival} table={t} />;
    }
    case "transparent-coin-age": {
      const points = data.coinAge?.monthEnds ?? [];
      if (points.length < 2) return unavailable("The coin age series");
      return (
        <StackedAreaChart
          {...drawn}
          series={ageBands(points)}
          labels={points.map((p) => monthShort(monthStartOf(p.asOf)))}
          readoutLabels={points.map((p) => `end of ${monthLong(monthStartOf(p.asOf))}`)}
          formatValue={formatZecCompact}
          formatTick={formatZecTick}
          highlightKey={highlightKey}
          bandGaps
          ariaLabel="Transparent ZEC by how long it has sat unspent, at each month's end"
        />
      );
    }
    case "orphan-rate": {
      if (!data.orphanRate || data.orphanRate.days.length === 0) {
        return unavailable("The orphan rate");
      }
      return <OrphanRateChart {...drawn} series={data.orphanRate} />;
    }
    case "inflow-by-chain":
    case "outflow-by-chain":
    case "volume-by-venue": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The cross-chain series");
      const venues = slug === "volume-by-venue";
      const label = (key: string) =>
        key === FOLDED_KEY
          ? "Other chains"
          : venues
            ? protocolLabel(key as CrossChainProtocol)
            : chainName(key);
      const colour = (key: string) =>
        key === FOLDED_KEY
          ? FOLDED_FLOW_CLASS
          : venues
            ? VENUE_CLASSES[key as CrossChainProtocol]
            : flowPaletteClass(key);
      return (
        <RankedBarsChart
          {...drawn}
          series={(t.keys ?? []).map((key, i) => ({
            key,
            label: label(key),
            colorClass: colour(key),
            values: column(t, i).map((v) => v ?? 0),
          }))}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          running={runningMonth(t, data.asOf)}
          foldKey={FOLDED_KEY}
          formatValue={formatZecCompact}
          formatSum={(v) => `${formatZecVolumeCompact(v)} ZEC`}
          formatTick={formatZecTick}
          ariaLabel={
            slug === "inflow-by-chain"
              ? "ZEC arriving on Zcash per month, by source chain"
              : slug === "outflow-by-chain"
                ? "ZEC leaving Zcash per month, by destination chain"
                : "ZEC swapped per month through each venue, both directions"
          }
        />
      );
    }
    case "shielded-capable-swaps": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The cross-chain series");
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          series={[
            { name: "Share of swaps", values: column(t, 0), className: RANKED_LINES[0] },
            { name: "Share of ZEC", values: column(t, 1), className: RANKED_LINES[1] },
          ]}
          yMax={100}
          formatValue={(v) => formatSharePct(v)}
          formatTick={formatShareTick}
          ariaLabel="Share of swaps into ZEC each month sent to a shielded-capable address, by swaps and by ZEC"
        />
      );
    }
    case "supply-issuance": {
      if (!data.supply || !data.halving) return unavailable("The issuance series");
      return (
        <IssuancePanel
          {...drawn}
          snapshot={issuanceSnapshot(data.supply, data.halving, data.supplyNow, data.asOf)}
        />
      );
    }
    case "shielded-capable-by-chain": {
      const t = chartTable(slug, data, range);
      if (!t) return unavailable("The cross-chain series");
      if (t.rows.length === 0) {
        return <p className="text-sm text-ink-faint">No swaps into ZEC in this window.</p>;
      }
      return <CapableByChainChart wide={image !== undefined} table={t} />;
    }
    case "pools-to-majority": {
      if (!data.minerMonths || data.minerMonths.periods.length < 2) {
        return unavailable("The mining series");
      }
      return <PoolsToMajorityChart {...drawn} series={data.minerMonths} />;
    }
    case "shielded-share": {
      const t = chartTable(slug, data, range);
      if (!t || t.rows.length < 2) return unavailable("The supply series");
      const zec = (v: ChartCell) => (v === null ? "—" : formatZecWhole(v));
      return (
        <MultiLineChart
          {...drawn}
          labels={tableLabels(t)}
          readoutLabels={tableReadout(t)}
          series={[{ name: "Shielded", values: column(t, 0), className: KIND_CLASSES.shielded }]}
          formatValue={(v) => formatSharePct(v)}
          formatTick={formatShareTick}
          contextRows={[
            { name: "Shielded ZEC", values: column(t, 1).map(zec) },
            { name: "Circulating ZEC", values: column(t, 2).map(zec) },
          ]}
          ariaLabel={`Share of circulating ZEC held in the shielded pools, per ${t.period}`}
        />
      );
    }
  }
}
