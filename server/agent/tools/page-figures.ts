import {
  fees24hIsComplete,
  indexMaturity,
  NET_MATURITY_MAX_NEW_SHARE,
  orphanRatePct,
  utcDayFromSeconds,
  type NetCrawlHistory,
  type OrphanRateSeries,
  type ReorgWeekSeries,
} from "@/domain";
import { formatCount, formatSharePct, formatZecAmount } from "@/lib/format";
import { asRecord } from "./json";
import { NOT_SHAPED } from "./node-software";

/**
 * Figures a page prints that `/v1` does not publish, read privately for `chain_status`: the
 * rolling 24-hour fee total (/analytics, /blocks, /txs), the orphan rate and weekly reorg counts
 * beside the reorg log (/reorgs), and the crawl index's maturity beside the node counts
 * (/network). Each rate and total arrives as text with its denominator.
 */

/** Recent days of the orphan-rate series handed to the model; the windows carry the rest. */
const ORPHAN_RATE_RECENT_DAYS = 14;

/** An instant's ISO form, for a field the payload layer would not date by its name. */
const iso = (seconds: number | null) =>
  seconds === null ? null : new Date(seconds * 1000).toISOString();

/** The trailing-day fee total, with the block coverage that makes it exact or a floor. */
export function enrichFees24h(payload: unknown): unknown {
  const r = asRecord(payload);
  if (
    r === null ||
    typeof r.zat !== "number" ||
    typeof r.blocksCovered !== "number" ||
    typeof r.blocksTotal !== "number"
  ) {
    return { unavailable: NOT_SHAPED("24-hour fee total") };
  }
  const fees = { zat: r.zat, blocksCovered: r.blocksCovered, blocksTotal: r.blocksTotal };
  // No measured block, no figure: a sum over nothing is unmeasured, not a complete zero.
  if (fees.blocksCovered === 0) {
    return {
      feesZat: null,
      blocksCovered: 0,
      blocksTotal: fees.blocksTotal,
      complete: null,
      feesText: null,
    };
  }
  const complete = fees24hIsComplete(fees);
  return {
    feesZat: fees.zat,
    blocksCovered: fees.blocksCovered,
    blocksTotal: fees.blocksTotal,
    complete,
    feesText: complete
      ? `${formatZecAmount(fees.zat)} ZEC across ${formatCount(fees.blocksTotal)} blocks`
      : `at least ${formatZecAmount(fees.zat)} ZEC, from ${formatCount(fees.blocksCovered)} of ${formatCount(fees.blocksTotal)} blocks`,
  };
}

function isOrphanRate(value: unknown): value is OrphanRateSeries {
  const r = asRecord(value);
  return r !== null && Array.isArray(r.windows) && Array.isArray(r.days);
}

/** "0.42% (12 orphaned over 2,860 canonical blocks)"; null over no blocks, never 0%. */
function rateText(orphans: number, blocks: number): string | null {
  const pct = orphanRatePct({ orphans, blocks });
  if (pct === null) return null;
  return `${formatSharePct(pct, 2)} (${formatCount(orphans)} orphaned over ${formatCount(blocks)} canonical blocks)`;
}

/** The observed orphan rate per window, and its newest days. */
export function enrichOrphanRate(payload: unknown): unknown {
  if (!isOrphanRate(payload)) return { unavailable: NOT_SHAPED("orphan rate") };
  const days = payload.days.slice(-ORPHAN_RATE_RECENT_DAYS);
  return {
    observingSince: payload.observingSince,
    observingSinceUtc: iso(payload.observingSince),
    asOf: payload.asOf,
    upgrade: payload.upgrade,
    windows: payload.windows.map((w) => ({
      window: w.key,
      rateText:
        rateText(w.orphans, w.blocks) ??
        "no rate: this node stored no canonical block in the window",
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
  if (r === null || !Array.isArray(r.weeks))
    return { unavailable: NOT_SHAPED("weekly reorg counts") };
  return {
    observingSince: r.observingSince,
    observingSinceUtc: iso(r.observingSince),
    weeks: r.weeks.map(
      (w) =>
        `week of ${utcDayFromSeconds(w.timestamp)}: ${w.reorgs} ${w.reorgs === 1 ? "reorg" : "reorgs"}${w.reorgs > 0 ? `, deepest ${w.deepest}` : ""}`,
    ),
  };
}

function isCrawlHistory(value: unknown): value is NetCrawlHistory {
  const r = asRecord(value);
  return r !== null && Array.isArray(r.crawls) && typeof r.total === "number";
}

/**
 * How settled the crawl's index is, as every /network tab prints it: days watched, and the share of
 * known addresses that are new each day, against the rule `indexMaturity` encodes. The known count
 * and the read's instant come from the `/v1/nodes` read beside it, so the share has the page's
 * denominator; without that read no share is given.
 */
export function enrichCrawlMaturity(
  payload: unknown,
  _valuation?: unknown,
  siblings: ReadonlyMap<string, unknown> = new Map(),
): unknown {
  if (!isCrawlHistory(payload)) return { unavailable: NOT_SHAPED("crawl history") };
  const nodes = asRecord(siblings.get("/v1/nodes"));
  const known = asRecord(nodes?.data)?.knownAddresses;
  const lastFinished = payload.crawls.at(-1)?.finishedAt ?? null;
  const now = typeof nodes?.asOf === "number" ? nodes.asOf : lastFinished;
  if (typeof known !== "number" || now === null) {
    return {
      crawls: payload.total,
      firstCrawlAt: payload.firstStartedAt,
      indexMaturity: null,
      indexMaturityUnavailable: "the node counts read beside it failed, so no share can be given",
    };
  }
  const m = indexMaturity(payload, known, now);
  const unjudged = m.newPerDayShare === null && m.daysWatched >= m.dayGoal;
  return {
    crawls: payload.total,
    firstCrawlAt: payload.firstStartedAt,
    indexMaturity: {
      daysWatched: Math.floor(m.daysWatched * 10) / 10,
      dayGoal: m.dayGoal,
      newPerDay:
        m.newPerDayShare === null
          ? null
          : `${formatCount(m.newPerDayShare.numerator)} new addresses a day of ${formatCount(m.newPerDayShare.denominator)} known (${formatSharePct(m.newPerDayShare.pct, m.newPerDayShare.pct < 10 ? 1 : 0)})`,
      // Too few days watched is a measured "not yet"; past them, no share means no verdict, since
      // "not settled" would claim a climb nobody measured.
      settled: unjudged ? null : m.settled,
      ...(unjudged
        ? {
            settledUnknown:
              "no day's new-address share could be measured, so whether the index has settled is not known",
          }
        : {}),
      rule: `settled once watched ${m.dayGoal} days and adding under ${Math.round(NET_MATURITY_MAX_NEW_SHARE * 100)}% of known addresses a day`,
    },
  };
}
