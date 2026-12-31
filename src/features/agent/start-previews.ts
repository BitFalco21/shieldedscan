import {
  blockSharePct,
  circulatingZat,
  exchangeHoldingTotals,
  EXCHANGES,
  exchangeName,
  groupMiners,
  shieldedShareOfCirculatingPct,
  shieldedZat,
  utcDayFromSeconds,
  type ExchangeAddressHoldings,
  type HalvingSchedule,
  type MinersOverview,
  type SupplyBreakdown,
} from "@/domain";
import type { LargestTx } from "@/domain/day-facts";
import type { ChartThumb } from "@/components/ChartThumbnail";
import { formatCount, formatSharePct, formatUsd, formatZecAmount } from "@/lib/format";
import { network } from "@/lib/network";
import { START_WINDOW_DAYS, type StartCardId } from "./start-questions";

/**
 * The live figures drawn on the start cards. Each is made from the same read the answer behind the
 * card is, says when or over what it holds, and is null when that read failed or is not whole: a
 * card then shows its icon, never a partial ranking.
 */

export interface PreviewRow {
  /** The id of a committed logo, or null for a row that has none. */
  logo: string | null;
  name: string;
  value: string;
  /** The bar's length against the longest row, 0 to 100. */
  bar: number;
}

export type PreviewBody =
  | { form: "bars"; rows: PreviewRow[]; note?: string }
  | { form: "chart"; thumb: ChartThumb }
  | { form: "figure"; value: string; pct: number; note: string }
  | { form: "pairs"; rows: { name: string; value: string }[]; note?: string };

export type StartPreview = PreviewBody & {
  /** What the figures cover, beside the card's kind. A `note` says what they count. */
  scope: string;
};

export type StartPreviews = Record<StartCardId, StartPreview | null>;

export const PREVIEW_ROWS = 3;

const zecCount = (zat: number) => formatCount(Math.round(zat / 100_000_000));
const atBlock = (height: number) => `at block ${formatCount(height)}`;

export function exchangesPreview(held: ExchangeAddressHoldings | null): StartPreview | null {
  if (held === null) return null;
  const totals = exchangeHoldingTotals(held.rows);
  // An unknown balance could belong anywhere in the order.
  const known = EXCHANGES.flatMap((id) => (totals[id] === null ? [] : [{ id, zat: totals[id] }]));
  if (known.length < EXCHANGES.length) return null;
  const top = known.sort((a, b) => b.zat - a.zat).slice(0, PREVIEW_ROWS);
  const most = top[0]!.zat;
  if (most <= 0) return null;
  return {
    form: "bars",
    scope: atBlock(held.toHeight),
    // The addresses this explorer labels, so never an exchange's whole holdings.
    note: "ZEC on labelled addresses",
    rows: top.map(({ id, zat }) => ({
      logo: id,
      name: exchangeName(id),
      value: zecCount(zat),
      bar: (100 * zat) / most,
    })),
  };
}

export function miningPoolsPreview(o: MinersOverview | null): StartPreview | null {
  if (o === null || o.daysComputed < o.daysExpected) return null;
  const { pools, strays } = groupMiners(o);
  // A pool this build has no name for could rank anywhere.
  if (strays.length > 0) return null;
  const top = pools.slice(0, PREVIEW_ROWS);
  const most = top[0]?.blocks ?? 0;
  if (most === 0 || o.blocks === 0) return null;
  return {
    form: "bars",
    scope: `last ${START_WINDOW_DAYS} days`,
    rows: top.map(({ pool, blocks }) => ({
      logo: pool.logo,
      name: pool.name,
      value: formatSharePct(blockSharePct(blocks, o.blocks)!),
      bar: (100 * blocks) / most,
    })),
  };
}

export function shieldedPreview(supply: SupplyBreakdown | null): StartPreview | null {
  if (supply === null) return null;
  const shielded = shieldedZat(supply);
  const pct = shieldedShareOfCirculatingPct(shielded, circulatingZat(supply, network));
  if (pct === null) return null;
  return {
    form: "figure",
    scope: atBlock(supply.height),
    value: zecCount(shielded),
    pct,
    note: `${formatSharePct(pct)} of circulating ZEC`,
  };
}

export function largestPreview(rows: readonly LargestTx[] | null): StartPreview | null {
  if (rows === null || rows.length === 0) return null;
  return {
    form: "pairs",
    scope: `last ${START_WINDOW_DAYS} days`,
    note: "ZEC paid transparently",
    rows: rows.slice(0, PREVIEW_ROWS).map((t) => ({
      name: utcDayFromSeconds(t.timestamp),
      value: formatZecAmount(t.zat),
    })),
  };
}

export function halvingPricesPreview(
  schedule: HalvingSchedule | null,
  dailyUsd: Record<string, number> | null,
): StartPreview | null {
  if (schedule === null || dailyUsd === null) return null;
  const days = schedule.events.flatMap((e) =>
    e.kind === "halving" && e.at !== null ? [utcDayFromSeconds(e.at)] : [],
  );
  const rows = days.flatMap((day) => {
    const usd = dailyUsd[day];
    return usd === undefined ? [] : [{ name: day, value: formatUsd(usd) }];
  });
  // A halving without its price would read as one that never was.
  if (rows.length === 0 || rows.length < days.length) return null;
  return { form: "pairs", scope: "daily close", rows };
}

export const chartPreviewOf = (thumb: ChartThumb | null, since: string | null) =>
  thumb === null || since === null
    ? null
    : ({ form: "chart", scope: `since ${since}`, thumb } satisfies StartPreview);
