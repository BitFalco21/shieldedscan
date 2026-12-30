import type { ChartRange, ExchangeReserveDay, NodeBands } from "@/domain";
import { COIN_AGE_BANDS, type CoinAgePoint } from "@/domain/coin-age";
import {
  FEE_CONVENTION_KINDS,
  type FeeConventionCounts,
  type FeeConventionPoint,
} from "@/domain/fee-convention";
import { monthStartOf } from "./coin-age-series";
import {
  chartRangeDays,
  destinationsByChain,
  destinationSwaps,
  foldDestinations,
  shieldedCapableSharePct,
  ARRIVAL_ALL_GROUP,
  BLOCK_ARRIVAL_GROUPS,
  blocksTargetForDay,
  hostingBands,
  countryBands,
  softwareBands,
  softwareHistory,
  EXCHANGES,
  exchangeReserveTotal,
  issuanceOutlook,
  poolsToMajority,
  netIssuedZat,
  notesAdded,
  orchardDrainSeries,
  shieldedSplits,
  CURRENT_UPGRADE,
  CURRENT_UPGRADE_RELEASES,
  readinessHistory,
  sliceRange,
  sliceTail,
  utcDayFromSeconds,
} from "@/domain";
import { NODE_BAND_SLOTS } from "@/lib/node-band-palette";
import type { ChartSlug } from "./catalog";
import type { ChartData } from "./chart-data";

/** One cell: a number as published (zatoshi, counts, USD), or null where the chart draws a gap. */
export type ChartCell = number | null;

/**
 * The points a chart plots, as a table: the first column labels the period, the rest are the
 * series in their published units.
 *
 * Each case picks the same source and the same window as `ChartFigure` does for that slug, so the
 * CSV a reader downloads, the gallery's sparkline and its headline figure all come from what the
 * chart draws. Amounts stay in zatoshi, as the API publishes them: a CSV is for computing with,
 * and a formatted ZEC string is not a number.
 */
export interface ChartTable {
  /**
   * "day", "week" (ISO, labelled by its Monday), "month" or "hour"; or "chain", for a table with
   * one row per counterpart chain over one window, labelled by `rowKeys`.
   */
  period: "day" | "week" | "month" | "hour" | "chain";
  columns: string[];
  /**
   * What each column stands for, where the column name alone cannot carry it: the source chain's
   * ticker behind each of `inflow-by-chain`'s columns, so the figure colours and names it.
   */
  keys?: string[];
  /** Unix seconds of each row, oldest first. Empty for a "chain" table. */
  timestamps: number[];
  /** A "chain" table's row labels: a ticker, or `FOLDED_KEY` for the folded tail. */
  rowKeys?: string[];
  rows: ChartCell[][];
}

/** `YYYY-MM` for a month point. */
const utcMonth = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 7);

/** `YYYY-MM-DDTHH:00Z` for an hourly point. */
const utcHour = (ts: number) => `${new Date(ts * 1000).toISOString().slice(0, 13)}:00Z`;

/** The period label of a row, as the CSV's first column prints it. */
export function periodLabel(table: ChartTable, index: number): string {
  if (table.rowKeys) return table.rowKeys[index]!;
  const ts = table.timestamps[index]!;
  if (table.period === "month") return utcMonth(ts);
  if (table.period === "hour") return utcHour(ts);
  return utcDayFromSeconds(ts);
}

function table<T extends { timestamp: number }>(
  period: ChartTable["period"],
  points: readonly T[],
  columns: { name: string; value: (p: T) => ChartCell }[],
): ChartTable {
  return {
    period,
    columns: columns.map((c) => c.name),
    timestamps: points.map((p) => p.timestamp),
    rows: points.map((p) => columns.map((c) => c.value(p))),
  };
}

const dayTs = (day: string) => Date.parse(`${day}T00:00:00Z`) / 1000;

/** The node-history bands a chart draws over its range: one builder for the chart and its CSV. */
export function nodeBands(
  slug: "node-releases" | "node-hosting" | "node-countries",
  data: ChartData,
  range: ChartRange,
): NodeBands | null {
  if (slug === "node-releases") {
    if (!data.releases) return null;
    const days = sliceRange(softwareHistory(data.releases.history), (d) => dayTs(d.day), range);
    return softwareBands(days, NODE_BAND_SLOTS);
  }
  if (slug === "node-countries") {
    if (!data.countries) return null;
    return countryBands(
      sliceRange(data.countries.days, (d) => dayTs(d.day), range),
      NODE_BAND_SLOTS,
    );
  }
  if (!data.hosting) return null;
  return hostingBands(
    sliceRange(data.hosting.days, (d) => dayTs(d.day), range),
    NODE_BAND_SLOTS,
  );
}

/**
 * Charts with no range control: their whole series is either narrower than the shortest range
 * (ironwood-balance) or than all but one (orphan-rate's sixty days), or monthly or weekly with no
 * daily sibling, where thirty days would be one or four points.
 */
export const UNRANGED: ReadonlySet<ChartSlug> = new Set([
  "ironwood-balance",
  "miner-concentration",
  "reorgs",
  "orphan-rate",
  "inflow-by-chain",
  "outflow-by-chain",
  "volume-by-venue",
  "shielded-capable-swaps",
  // A projection to 2040: a 30-day window of it would be a flat line.
  "supply-issuance",
  "pools-to-majority",
  // From NU7, and read over its trailing 366 days at most.
  "issuance-vs-nsm",
  // Month-ends only: thirty days would be one point.
  "transparent-coin-age",
]);

/** The span under which a series is drawn by day even at ALL: under four months, months are too few. */
const MONTHLY_MIN_SPAN = 120 * 86_400;

/** Chains drawn on their own in the inflow and outflow charts; the rest fold into one band. */
export const CHAINS_SHOWN = 6;

/** The fold's key: not a chain, and coloured as the Sankey colours its folded tail. */
export const FOLDED_KEY = "OTHER";

/** More months than Zcash will have by 2060: past it, a date is wrong rather than late. */
const MAX_MONTHS = 520;

/** Every month from the first to the last, so time keeps its spacing. */
function everyMonth(first: number, last: number): number[] {
  const out: number[] = [];
  for (let d = new Date(first * 1000); d.getTime() / 1000 <= last && out.length < MAX_MONTHS;) {
    out.push(d.getTime() / 1000);
    d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1));
  }
  return out;
}

/**
 * Monthly sums per key: the `shown` largest keys by all-time total on their own, then one
 * `FOLDED_KEY` band for the rest, so the colours and the order hold still as the months go by.
 * Every month from the first to the last is a row, and a month a key saw nothing is a measured
 * zero: every indexed swap is counted.
 */
function foldedMonths(
  points: readonly { timestamp: number; key: string; zat: number }[],
  shown: number,
  column: (key: string) => string,
): ChartTable {
  const totals = new Map<string, number>();
  for (const p of points) totals.set(p.key, (totals.get(p.key) ?? 0) + p.zat);
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([key]) => key);
  const own = ranked.slice(0, shown);
  const keys = ranked.length > own.length ? [...own, FOLDED_KEY] : own;
  const months = new Map<number, Map<string, number>>();
  for (const p of points) {
    const key = own.includes(p.key) ? p.key : FOLDED_KEY;
    const month = months.get(p.timestamp) ?? new Map<string, number>();
    month.set(key, (month.get(key) ?? 0) + p.zat);
    months.set(p.timestamp, month);
  }
  const seen = [...months.keys()].sort((a, b) => a - b);
  const timestamps = seen.length > 0 ? everyMonth(seen[0]!, seen.at(-1)!) : [];
  return {
    period: "month",
    columns: keys.map((k) => column(k.toLowerCase().replace(/-/g, "_"))),
    keys,
    timestamps,
    rows: timestamps.map((ts) => keys.map((k) => months.get(ts)?.get(k) ?? 0)),
  };
}

/** The last row of each UTC month, stamped with the month's start: a level read at its close. */
function monthCloses<T extends { timestamp: number }>(points: readonly T[]): T[] {
  const byMonth = new Map<number, T>();
  for (const p of points) {
    const d = new Date(p.timestamp * 1000);
    byMonth.set(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()) / 1000, p);
  }
  return [...byMonth.entries()].map(([timestamp, p]) => ({ ...p, timestamp }));
}

/** The address kinds that can receive shielded funds, as `/v1/crosschain/destinations` counts. */
const SHIELDED_CAPABLE: ReadonlySet<string> = new Set(["sapling", "unified"]);

/** A share of a whole in percent, to the hundredth of a point; null over nothing. */
const share = (part: number, whole: number): ChartCell =>
  whole === 0 ? null : Math.round((10_000 * part) / whole) / 100;

/**
 * The last row of a monthly table when its month was still running at `asOf`, with the day of
 * the month the data reaches: drawn as a whole month, it would read as a collapse. Null when
 * every month shown had ended, or `asOf` is unknown.
 */
export function runningMonth(
  t: ChartTable,
  asOf: number,
): { index: number; throughDay: number } | null {
  if (t.period !== "month" || asOf <= 0 || t.timestamps.length === 0) return null;
  const at = new Date(asOf * 1000);
  const monthStart = Date.UTC(at.getUTCFullYear(), at.getUTCMonth()) / 1000;
  const index = t.timestamps.length - 1;
  return t.timestamps[index] === monthStart ? { index, throughDay: at.getUTCDate() } : null;
}

/** Null when the chart's series is unreadable, exactly when `ChartFigure` renders "unavailable". */
export function chartTable(
  slug: ChartSlug,
  data: ChartData,
  requested: ChartRange,
): ChartTable | null {
  const range: ChartRange = UNRANGED.has(slug) ? "all" : requested;
  // The monthly charts read their daily sibling for every range short of ALL, as the figure does.
  const daily = range !== "all";
  const grain = daily ? "day" : "month";
  switch (slug) {
    case "transactions-by-kind": {
      const source = daily ? data.days : data.months;
      if (!source) return null;
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "transparent_txs", value: (p) => p.transparentTxs },
          { name: "mixed_txs", value: (p) => p.mixedTxs },
          { name: "fully_shielded_txs", value: (p) => p.shieldedTxs },
        ],
      );
    }
    case "pool-balances": {
      const source = daily ? data.days : data.months;
      if (!source) return null;
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "sprout_zat", value: (p) => p.sproutZat },
          { name: "sapling_zat", value: (p) => p.saplingZat },
          { name: "orchard_zat", value: (p) => p.orchardZat },
          { name: "ironwood_zat", value: (p) => p.ironwoodZat },
        ],
      );
    }
    case "pool-usage": {
      if (!data.poolUsage) return null;
      return table(
        "day",
        sliceRange(data.poolUsage, (p) => p.timestamp, range),
        [
          { name: "sprout_txs", value: (p) => p.sproutTxs },
          { name: "sapling_txs", value: (p) => p.saplingTxs },
          { name: "orchard_txs", value: (p) => p.orchardTxs },
          { name: "ironwood_txs", value: (p) => p.ironwoodTxs },
        ],
      );
    }
    case "pool-migrations": {
      if (!data.poolMigrations) return null;
      return table(
        "day",
        sliceRange(data.poolMigrations, (p) => p.timestamp, range),
        [
          { name: "to_sprout_zat", value: (p) => p.toSproutZat },
          { name: "to_sapling_zat", value: (p) => p.toSaplingZat },
          { name: "to_orchard_zat", value: (p) => p.toOrchardZat },
          { name: "to_ironwood_zat", value: (p) => p.toIronwoodZat },
        ],
      );
    }
    case "shielding-flow": {
      const source = daily ? data.flowDays : data.flow;
      if (!source) return null;
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "shielded_zat", value: (p) => p.shieldedZat },
          { name: "unshielded_zat", value: (p) => p.unshieldedZat },
        ],
      );
    }
    case "median-fee": {
      const source = daily ? data.feesDaily : (data.fees?.monthly ?? null);
      if (!source) return null;
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "fully_shielded_median_zat", value: (p) => p.shieldedZat },
          { name: "mixed_median_zat", value: (p) => p.mixedZat },
          { name: "transparent_median_zat", value: (p) => p.transparentZat },
        ],
      );
    }
    case "shielded-supply": {
      if (!data.supply) return null;
      return table("day", sliceTail(data.supply, range), [
        { name: "shielded_zat", value: (p) => p.totalZat },
      ]);
    }
    case "ironwood-balance": {
      // No range control on this chart: its whole series is the window.
      if (!data.ironwood) return null;
      return table("hour", data.ironwood.balance, [
        { name: "ironwood_zat", value: (p) => p.ironwoodZat },
      ]);
    }
    case "price": {
      if (!data.prices) return null;
      const prices = data.prices;
      const days = sliceTail(Object.keys(prices).sort(), range);
      return {
        period: "day",
        columns: ["usd_close"],
        timestamps: days.map((d) => Date.parse(`${d}T00:00:00Z`) / 1000),
        rows: days.map((d) => [prices[d] ?? null]),
      };
    }
    case "difficulty": {
      if (!data.network) return null;
      return table(
        "day",
        sliceRange(data.network, (p) => p.timestamp, range),
        [{ name: "avg_difficulty", value: (p) => p.avgDifficulty }],
      );
    }
    case "block-size": {
      if (!data.network) return null;
      return table(
        "day",
        sliceRange(data.network, (p) => p.timestamp, range),
        [{ name: "avg_block_bytes", value: (p) => p.avgBlockBytes }],
      );
    }
    case "fee-totals": {
      if (!data.feeTotals) return null;
      const source = daily ? data.feeTotals.daily : data.feeTotals.monthly;
      // The block counts travel with each total: a period whose blocks are not all covered sums
      // fewer fees than were paid, and the CSV must say so as the chart's readout does.
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "fee_zat", value: (p) => p.feeZat },
          { name: "blocks_covered", value: (p) => p.blocksCovered },
          { name: "blocks", value: (p) => p.blocks },
        ],
      );
    }
    case "crosschain-volume": {
      if (!data.crosschainVolume) return null;
      const source = daily ? data.crosschainVolume.daily : data.crosschainVolume.monthly;
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "inbound_zat", value: (p) => p.inZat },
          { name: "outbound_zat", value: (p) => p.outZat },
        ],
      );
    }
    case "privacy-share": {
      const source = daily ? data.days : data.months;
      if (!source) return null;
      const total = (p: (typeof source)[number]) => p.transparentTxs + p.mixedTxs + p.shieldedTxs;
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "fully_shielded_pct", value: (p) => share(p.shieldedTxs, total(p)) },
          { name: "mixed_pct", value: (p) => share(p.mixedTxs, total(p)) },
          { name: "transparent_pct", value: (p) => share(p.transparentTxs, total(p)) },
          { name: "transactions", value: (p) => total(p) },
        ],
      );
    }
    case "fee-convention": {
      const source = daily ? data.feeConvention?.days : data.feeConvention?.months;
      if (!source) return null;
      const measured = (c: FeeConventionCounts) =>
        c.atConvention + c.belowConvention + c.aboveConvention;
      const all = (p: FeeConventionPoint, f: (c: FeeConventionCounts) => number) =>
        FEE_CONVENTION_KINDS.reduce((sum, k) => sum + f(p[k]), 0);
      // A kind with nothing measured is a gap, never 0%: the share has no denominator there.
      const pct = (k: (typeof FEE_CONVENTION_KINDS)[number]) => (p: FeeConventionPoint) =>
        share(p[k].atConvention, measured(p[k]));
      const counts = FEE_CONVENTION_KINDS.flatMap((k) => {
        const name = k === "shielded" ? "fully_shielded" : k;
        return [
          { name: `${name}_at`, value: (p: FeeConventionPoint) => p[k].atConvention },
          { name: `${name}_below`, value: (p: FeeConventionPoint) => p[k].belowConvention },
          { name: `${name}_above`, value: (p: FeeConventionPoint) => p[k].aboveConvention },
          { name: `${name}_unmeasured`, value: (p: FeeConventionPoint) => p[k].unmeasured },
        ];
      });
      return table(
        grain,
        sliceRange(source, (p) => p.timestamp, range),
        [
          { name: "fully_shielded_at_convention_pct", value: pct("shielded") },
          { name: "mixed_at_convention_pct", value: pct("mixed") },
          { name: "transparent_at_convention_pct", value: pct("transparent") },
          { name: "measured", value: (p) => all(p, measured) },
          { name: "unmeasured", value: (p) => all(p, (c) => c.unmeasured) },
          { name: "days_pending", value: (p) => p.daysPending ?? 0 },
          ...counts,
        ],
      );
    }
    case "anonymity-set": {
      if (!data.noteTrees) return null;
      return table(
        "day",
        sliceRange(data.noteTrees, (p) => p.timestamp, range),
        [
          { name: "sapling_notes", value: (p) => p.saplingNotes },
          { name: "orchard_notes", value: (p) => p.orchardNotes },
          { name: "ironwood_notes", value: (p) => p.ironwoodNotes },
        ],
      );
    }
    case "orchard-migration": {
      const drain = data.ironwood?.orchardDrain;
      if (!drain) return null;
      return table(
        "day",
        sliceRange(orchardDrainSeries(drain), (p) => p.timestamp, range),
        [
          { name: "migrated_to_ironwood_zat", value: (p) => p.cumulativeZat },
          { name: "orchard_remaining_zat", value: (p) => p.orchardZat },
          { name: "migrated_that_day_zat", value: (p) => p.migratedZat },
          { name: "share_of_pre_activation_orchard_pct", value: (p) => p.sharePct },
          { name: "close_height", value: (p) => p.closeHeight },
        ],
      );
    }
    case "issuance-vs-nsm": {
      if (!data.nsm) return null;
      // Complete days only: today, still running, would end the lines in a collapse.
      const days = data.nsm.days
        .filter((d) => !d.partial)
        .map((d) => ({ ...d, timestamp: Date.parse(`${d.day}T00:00:00Z`) / 1000 }));
      return table("day", days, [
        { name: "issued_zat", value: (d) => d.issuedZat },
        { name: "to_nsm_zat", value: (d) => d.nsmZat },
        { name: "issued_net_of_nsm_zat", value: (d) => netIssuedZat(d) },
        { name: "blocks", value: (d) => d.blocks },
      ]);
    }
    case "notes-added": {
      if (!data.noteTrees) return null;
      // Months only where there are enough of them to draw: a young series stays by day.
      const span = (data.noteTrees.at(-1)?.timestamp ?? 0) - (data.noteTrees[0]?.timestamp ?? 0);
      const g = grain === "month" && span < MONTHLY_MIN_SPAN ? "day" : grain;
      // Growth over the whole history first, so a window's first day keeps its base.
      return table(
        g,
        sliceRange(notesAdded(data.noteTrees, g), (p) => p.timestamp, range),
        [
          { name: "sapling_notes_added", value: (p) => p.sapling },
          { name: "orchard_notes_added", value: (p) => p.orchard },
          { name: "ironwood_notes_added", value: (p) => p.ironwood },
        ],
      );
    }
    case "blocks-per-day": {
      if (!data.blocksDaily) return null;
      return table(
        "day",
        sliceRange(data.blocksDaily, (p) => p.timestamp, range),
        [
          { name: "blocks", value: (p) => p.blocks },
          { name: "target_blocks", value: (p) => blocksTargetForDay(p) },
          { name: "top_height", value: (p) => p.topHeight },
        ],
      );
    }
    case "exchange-reserves": {
      if (!data.exchangeReserves) return null;
      return table(
        "day",
        sliceRange(data.exchangeReserves, (p) => p.timestamp, range),
        [
          ...EXCHANGES.map((e) => ({
            name: `${e}_zat`,
            value: (p: ExchangeReserveDay) => p.zat[e],
          })),
          { name: "close_height", value: (p) => p.closeHeight },
          // Of the exchanges seen by the day, so it is stated where some columns are not.
          { name: "total_zat", value: (p) => exchangeReserveTotal(p) },
        ],
      );
    }
    case "transparent-activity": {
      if (!data.transparentDays) return null;
      return table(
        "day",
        sliceRange(data.transparentDays, (p) => p.timestamp, range),
        [{ name: "active_addresses", value: (p) => p.activeAddresses }],
      );
    }
    case "block-arrival-age": {
      if (!data.blockArrival) return null;
      const days = data.blockArrival.days.map((d) => ({
        ...d,
        timestamp: Date.parse(`${d.day}T00:00:00Z`) / 1000,
      }));
      const of = (d: (typeof days)[number], group: string) =>
        d.groups.find((g) => g.group === group) ?? null;
      return table(
        "day",
        sliceRange(days, (p) => p.timestamp, range),
        [
          { name: "median_s", value: (p) => of(p, ARRIVAL_ALL_GROUP)?.p50Seconds ?? null },
          { name: "p90_s", value: (p) => of(p, ARRIVAL_ALL_GROUP)?.p90Seconds ?? null },
          { name: "measured", value: (p) => of(p, ARRIVAL_ALL_GROUP)?.measured ?? 0 },
          { name: "late", value: (p) => of(p, ARRIVAL_ALL_GROUP)?.late ?? 0 },
          { name: "partial", value: (p) => (p.partial ? 1 : 0) },
          ...BLOCK_ARRIVAL_GROUPS.flatMap((g) => [
            {
              name: `${g}_median_s`,
              value: (p: (typeof days)[number]) => of(p, g)?.p50Seconds ?? null,
            },
            {
              name: `${g}_p90_s`,
              value: (p: (typeof days)[number]) => of(p, g)?.p90Seconds ?? null,
            },
            { name: `${g}_measured`, value: (p: (typeof days)[number]) => of(p, g)?.measured ?? 0 },
          ]),
        ],
      );
    }
    case "node-releases":
    case "node-hosting":
    case "node-countries": {
      const bands = nodeBands(slug, data, range);
      if (!bands) return null;
      const column = (label: string) => label.toLowerCase().replace(/[^a-z0-9.]+/g, "_");
      return {
        period: "day",
        columns: ["answering", ...bands.labels.map(column)],
        keys: ["answering", ...bands.labels],
        timestamps: bands.days.map((d) => Date.parse(`${d}T00:00:00Z`) / 1000),
        rows: bands.days.map((_, j) => [bands.answering[j]!, ...bands.nodes.map((n) => n[j]!)]),
      };
    }
    case "upgrade-readiness": {
      if (!data.releases) return null;
      const days = readinessHistory(
        data.releases.history,
        CURRENT_UPGRADE,
        "mainnet",
        CURRENT_UPGRADE_RELEASES,
      ).map((d) => ({ ...d, timestamp: Date.parse(`${d.day}T00:00:00Z`) / 1000 }));
      return table(
        "day",
        sliceRange(days, (p) => p.timestamp, range),
        [
          { name: "answering", value: (p) => p.answering },
          { name: "ready", value: (p) => p.ready },
          { name: "declares", value: (p) => p.declares },
          { name: "behind_tip", value: (p) => p.behindTip },
          { name: "tip_known", value: (p) => p.tipKnown },
        ],
      );
    }
    case "miner-concentration": {
      if (!data.minerShares) return null;
      return table("month", data.minerShares, [
        { name: "top1_pct", value: (p) => share(p.top1Blocks, p.blocks) },
        { name: "top3_pct", value: (p) => share(p.top3Blocks, p.blocks) },
        { name: "top10_pct", value: (p) => share(p.top10Blocks, p.blocks) },
        { name: "shielded_coinbase_pct", value: (p) => share(p.shieldedBlocks, p.blocks) },
        { name: "blocks", value: (p) => p.blocks },
        { name: "days_computed", value: (p) => p.days },
      ]);
    }
    case "reorgs": {
      if (!data.reorgWeeks || data.reorgWeeks.observingSince === null) return null;
      return table("week", data.reorgWeeks.weeks, [
        { name: "reorgs", value: (p) => p.reorgs },
        { name: "deepest", value: (p) => p.deepest },
      ]);
    }
    case "transparent-coin-age": {
      if (!data.coinAge) return null;
      return table(
        "month",
        data.coinAge.monthEnds.map((p) => ({ ...p, timestamp: monthStartOf(p.asOf) })),
        [
          { name: "close_height", value: (p) => p.height },
          ...COIN_AGE_BANDS.map((b) => ({
            name: `age_${b.key}_zat`,
            value: (p: CoinAgePoint) => p.bands.find((x) => x.key === b.key)?.valueZat ?? null,
          })),
        ],
      );
    }
    case "orphan-rate": {
      if (!data.orphanRate) return null;
      return table("day", data.orphanRate.days, [
        { name: "orphan_rate_pct", value: (p) => share(p.orphans, p.blocks) },
        { name: "orphans", value: (p) => p.orphans },
        { name: "canonical_blocks", value: (p) => p.blocks },
        { name: "partial", value: (p) => (p.partial ? 1 : 0) },
      ]);
    }
    case "inflow-by-chain":
      if (!data.chainInflow) return null;
      return foldedMonths(
        data.chainInflow.map((p) => ({ timestamp: p.timestamp, key: p.chain, zat: p.inZat })),
        CHAINS_SHOWN,
        (k) => `${k}_in_zat`,
      );
    case "outflow-by-chain":
      if (!data.chainOutflow) return null;
      return foldedMonths(
        data.chainOutflow.map((p) => ({ timestamp: p.timestamp, key: p.chain, zat: p.outZat })),
        CHAINS_SHOWN,
        (k) => `${k}_out_zat`,
      );
    case "volume-by-venue":
      if (!data.venueMonths) return null;
      // Gross: what each venue carried, both directions added, never netted.
      return foldedMonths(
        data.venueMonths.map((p) => ({
          timestamp: p.timestamp,
          key: p.protocol,
          zat: p.inZat + p.outZat,
        })),
        Number.POSITIVE_INFINITY,
        (k) => `${k}_zat`,
      );
    case "shielded-capable-swaps": {
      if (!data.inflowKinds) return null;
      const months = new Map<
        number,
        { swaps: number; capableSwaps: number; zat: number; capableZat: number }
      >();
      for (const p of data.inflowKinds) {
        // No published address: in neither side of either share, as the public API counts.
        if (p.kind === null) continue;
        const m = months.get(p.timestamp) ?? { swaps: 0, capableSwaps: 0, zat: 0, capableZat: 0 };
        const capable = SHIELDED_CAPABLE.has(p.kind);
        m.swaps += p.transfers;
        m.zat += p.zat;
        if (capable) {
          m.capableSwaps += p.transfers;
          m.capableZat += p.zat;
        }
        months.set(p.timestamp, m);
      }
      const seen = [...months.keys()].sort((a, b) => a - b);
      const timestamps = seen.length > 0 ? everyMonth(seen[0]!, seen.at(-1)!) : [];
      const points = timestamps.map((timestamp) => ({ timestamp, ...months.get(timestamp) }));
      return table("month", points, [
        {
          name: "capable_swaps_pct",
          value: (p) => (p.swaps ? share(p.capableSwaps!, p.swaps) : null),
        },
        { name: "capable_zec_pct", value: (p) => (p.zat ? share(p.capableZat!, p.zat) : null) },
        { name: "capable_swaps", value: (p) => p.capableSwaps ?? null },
        { name: "classified_swaps", value: (p) => p.swaps ?? null },
        { name: "capable_zat", value: (p) => p.capableZat ?? null },
        { name: "classified_zat", value: (p) => p.zat ?? null },
      ]);
    }
    case "supply-issuance": {
      if (!data.supply || !data.halving) return null;
      // Every point drawn: the observed closes, then the schedule's breakpoints, flagged as
      // projected because their dates are estimates.
      const { observed, projected } = issuanceOutlook(data.supply, data.halving, data.asOf);
      const points = [
        ...observed.map((p) => ({ ...p, projected: 0 })),
        ...projected.map((p) => ({ ...p, projected: 1 })),
      ];
      return {
        period: "day",
        columns: ["height", "issued_zat", "projected"],
        timestamps: points.map((p) => p.at),
        rows: points.map((p) => [p.height, p.issuedZat, p.projected]),
      };
    }
    case "shielded-capable-by-chain": {
      const days = chartRangeDays(range);
      const w = data.destinationWindows?.windows.find((x) => x.days === days);
      if (!w) return null;
      const rows = foldDestinations(destinationsByChain(w.buckets), CHAINS_SHOWN, FOLDED_KEY);
      return {
        period: "chain",
        columns: [
          "chains",
          "capable_pct",
          "capable_swaps",
          "transparent_swaps",
          "unpublished_swaps",
          "swaps",
          "capable_zat",
          "transparent_zat",
          "unpublished_zat",
        ],
        timestamps: [],
        rowKeys: rows.map((r) => r.chain),
        rows: rows.map((r) => {
          const pct = shieldedCapableSharePct(r);
          return [
            r.chains,
            pct === null ? null : Math.round(pct * 100) / 100,
            r.capable,
            r.transparent,
            r.unknown,
            destinationSwaps(r),
            r.capableZat,
            r.transparentZat,
            r.unknownZat,
          ];
        }),
      };
    }
    case "pools-to-majority": {
      if (!data.minerMonths) return null;
      const months = poolsToMajority(data.minerMonths).map((m) => ({
        ...m,
        timestamp: Date.parse(`${m.period}T00:00:00Z`) / 1000,
      }));
      return table("month", months, [
        { name: "pools_to_51pct", value: (m) => m.pools },
        { name: "pools_pct", value: (m) => share(m.poolsBlocks, m.blocks) },
        { name: "top1_pool_pct", value: (m) => share(m.top1Blocks, m.blocks) },
        { name: "top3_pools_pct", value: (m) => share(m.top3Blocks, m.blocks) },
        { name: "reviewed_pools_pct", value: (m) => share(m.reviewedBlocks, m.blocks) },
        { name: "blocks", value: (m) => m.blocks },
        { name: "partial", value: (m) => (m.partial ? 1 : 0) },
      ]);
    }
    case "shielded-share": {
      const supply = data.supplyDays;
      if (!supply) return null;
      // Split over the whole history first, so a gap is a gap whatever range is shown.
      const closes = shieldedSplits(supply).map((split, i) => ({
        timestamp: supply[i]!.timestamp,
        split,
      }));
      const days = sliceRange(closes, (p) => p.timestamp, range);
      return table(grain, daily ? days : monthCloses(days), [
        {
          name: "shielded_pct",
          value: (p) => (p.split ? share(p.split.shieldedZat, p.split.circulatingZat) : null),
        },
        { name: "shielded_zat", value: (p) => p.split?.shieldedZat ?? null },
        { name: "circulating_zat", value: (p) => p.split?.circulatingZat ?? null },
      ]);
    }
  }
}

/** The table as CSV: a header row, then one row per period. A null cell is an empty field. */
export function chartCsv(t: ChartTable): string {
  const header = [t.period, ...t.columns].join(",");
  const lines = t.rows.map((row, i) =>
    [periodLabel(t, i), ...row.map((cell) => (cell === null ? "" : String(cell)))].join(","),
  );
  return [header, ...lines].join("\n") + "\n";
}
