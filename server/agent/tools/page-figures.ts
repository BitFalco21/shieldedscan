import {
  orphanRatePct,
  utcDayFromSeconds,
  type OrphanRateSeries,
  type ReorgWeekSeries,
} from "@/domain";
import { formatCount, formatSharePct, formatZecAmount } from "@/lib/format";
import { asRecord } from "./json";

/**
 * Figures a page prints that ride along on an existing `chain_status` facet: the rolling 24-hour
 * fee total beside the fee schedule (/analytics, /blocks, /txs), and the orphan rate and weekly
 * reorg counts beside the reorg log (/reorgs). Each rate and total arrives as text with its
 * denominator, so the model divides nothing.
 */

/** Recent days of the orphan-rate series handed to the model; the windows carry the rest. */
const ORPHAN_RATE_RECENT_DAYS = 14;

/** The trailing-day fee total, with the block coverage that makes it exact or a floor. */
export function enrichFees24h(payload: unknown): unknown {
  const r = asRecord(payload);
  if (
    r === null ||
    typeof r.zat !== "number" ||
    typeof r.blocksCovered !== "number" ||
    typeof r.blocksTotal !== "number"
  ) {
    return payload;
  }
  const complete = r.blocksCovered >= r.blocksTotal;
  const measured = r.blocksCovered > 0;
  return {
    feesZat: measured ? r.zat : null,
    blocksCovered: r.blocksCovered,
    blocksTotal: r.blocksTotal,
    complete,
    feesText: !measured
      ? null
      : complete
        ? `${formatZecAmount(r.zat)} ZEC across ${formatCount(r.blocksTotal)} blocks`
        : `at least ${formatZecAmount(r.zat)} ZEC, from ${formatCount(r.blocksCovered)} of ${formatCount(r.blocksTotal)} blocks`,
  };
}

function isOrphanRate(value: unknown): value is OrphanRateSeries {
  const r = asRecord(value);
  return r !== null && Array.isArray(r.windows) && Array.isArray(r.days);
}

/** "0.42% (12 orphans over 2,860 blocks)"; null over no blocks, never 0%. */
function rateText(orphans: number, blocks: number): string | null {
  const pct = orphanRatePct({ orphans, blocks });
  if (pct === null) return null;
  return `${formatSharePct(pct, 2)} (${formatCount(orphans)} orphaned of ${formatCount(blocks)} canonical blocks)`;
}

/** The observed orphan rate per window, and its newest days. */
export function enrichOrphanRate(payload: unknown): unknown {
  if (!isOrphanRate(payload)) return payload;
  const days = payload.days.slice(-ORPHAN_RATE_RECENT_DAYS);
  return {
    observingSince: payload.observingSince,
    asOf: payload.asOf,
    upgrade: payload.upgrade,
    windows: payload.windows.map((w) => ({
      window: w.key,
      rateText: rateText(w.orphans, w.blocks),
      firstBlockAt: w.firstBlockAt,
      lastBlockAt: w.lastBlockAt,
    })),
    // One line a day: fourteen pretty-printed objects would outweigh the windows they sit under.
    days: days.map(
      (d) =>
        `${utcDayFromSeconds(d.timestamp)}${d.partial ? " (partial day)" : ""}: ${rateText(d.orphans, d.blocks) ?? "no blocks"}`,
    ),
    daysOmitted: payload.days.length - days.length,
  };
}

/** Reorgs per ISO week since observation began, newest last; a zero week is a watched week. */
export function enrichReorgWeeks(payload: unknown): unknown {
  const r = asRecord(payload) as ReorgWeekSeries | null;
  if (r === null || !Array.isArray(r.weeks)) return payload;
  return {
    observingSince: r.observingSince,
    weeks: r.weeks.map(
      (w) =>
        `week of ${utcDayFromSeconds(w.timestamp)}: ${w.reorgs} ${w.reorgs === 1 ? "reorg" : "reorgs"}${w.reorgs > 0 ? `, deepest ${w.deepest}` : ""}`,
    ),
  };
}
