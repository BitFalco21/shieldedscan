import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import type { TransactionFlowRow, TransactionFlows } from "./data";
import type { AnalyticsEnvelope, TransactionFlowBucket, TransactionFlowData } from "./dto";
import { bucketStarts } from "./buckets";
import type { ParsedWindow } from "./params";
import { zec } from "../format";

/**
 * `/v1/analytics/shielding-flow?basis=transaction`: ZEC shielded and unshielded with each
 * transaction counted once by its net across all pools, where the per-pool answer counts one that
 * uses two pools under both. The site's shielding-flow chart draws the same daily table.
 */
export const TRANSACTION_FLOW_BASIS =
  "each transaction's net change across all shielded pools, counted once: a shielding when value entered them, an unshielding when it left. Both are gross totals. A fully shielded transaction's fee leaves the pools, so it counts as unshielded. Coinbase is excluded.";

type Unknowns = AnalyticsEnvelope<unknown, unknown>["unknowns"];

const amount = (zat: number) => ({ amountZat: zat, amountZec: zec(zat) });

/**
 * One period. A period none of whose days has been counted states nothing: null with the reason,
 * because the table holds a row for every day a transaction moved.
 */
function bucket(
  row: Omit<TransactionFlowRow, "bucketTs"> | undefined,
  periodStart: string | null,
  path: string,
  absent: "unmeasured" | "nonexistent",
  unknowns: Unknowns,
): TransactionFlowBucket {
  const label = periodStart === null ? {} : { periodStart };
  if (row === undefined || row.days === 0) {
    for (const field of ["shielded", "unshielded", "netZat", "netZec"])
      unknowns[`${path}.${field}`] = absent;
    return {
      ...label,
      daysCounted: 0,
      shielded: null,
      unshielded: null,
      netZat: null,
      netZec: null,
    };
  }
  const net = row.shieldedZat - row.unshieldedZat;
  return {
    ...label,
    daysCounted: row.days,
    shielded: amount(row.shieldedZat),
    unshielded: amount(row.unshieldedZat),
    netZat: net,
    netZec: zec(net),
  };
}

export function buildTransactionFlow(
  { rows, firstDay }: TransactionFlows,
  w: ParsedWindow,
  interval: TransactionFlowData["interval"],
  lastDay: number | null,
): { data: TransactionFlowData; unknowns: Unknowns; floorNotes: string[] } {
  const unknowns: Unknowns = {};
  const totals = rows.reduce(
    (s, r) => ({
      days: s.days + r.days,
      shieldedZat: s.shieldedZat + r.shieldedZat,
      unshieldedZat: s.unshieldedZat + r.unshieldedZat,
    }),
    { days: 0, shieldedZat: 0, unshieldedZat: 0 },
  );
  // Before the first day held there was no transaction to count; after it, a gap is ours.
  const absentBefore = (end: number) =>
    firstDay !== null && end <= firstDay ? "nonexistent" : "unmeasured";
  const byBucket = new Map(rows.map((r) => [r.bucketTs, r]));
  const starts = bucketStarts(w, interval);
  const buckets = starts.map((ts, i) =>
    bucket(
      byBucket.get(ts),
      utcDayFromSeconds(ts),
      `data.buckets.${i}`,
      absentBefore(starts[i + 1] ?? w.toTimestamp),
      unknowns,
    ),
  );
  const floorNotes: string[] = [];
  if (firstDay === null || lastDay === null) {
    floorNotes.push("No day has been counted yet.");
  } else {
    const from = Math.max(w.fromTimestamp, firstDay);
    const to = Math.min(w.toTimestamp, lastDay + DAY_SECONDS);
    const missing = Math.max(0, (to - from) / DAY_SECONDS) - totals.days;
    if (missing > 0) {
      floorNotes.push(
        `${missing} day(s) in this window are not counted yet, so the totals are a lower bound.`,
      );
    }
  }
  return {
    data: {
      interval,
      totals: bucket(totals, null, "data.totals", absentBefore(w.toTimestamp), unknowns),
      buckets,
    },
    unknowns,
    floorNotes,
  };
}
