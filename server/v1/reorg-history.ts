import type { Pool } from "pg";
import {
  orphanRatePct,
  utcDayFromSeconds,
  type OrphanRateSeries,
  type OrphanRateSpan,
  type OrphanRateWindow,
  type ReorgWeekSeries,
  type UpgradeNetwork,
} from "@/domain";
import { DAY_SECONDS } from "@/domain/time";
import { loadOrphanRate, loadReorgWeeks, orphanRateUpgrade } from "../reorg-routes";
import type { V1OrphanRate, V1ReorgWeek, V1Unknowns } from "./dto";
import { OptionalRead } from "./optional-read";

/**
 * The orphan rate and the weekly counts beside `/v1/reorgs/summary`, from the loaders the /reorgs
 * page reads. The rate scans every block since observation began, so it is memoised and runs on the
 * pool of the memoised series, never the one the core routes answer from.
 */
export interface ReorgHistoryReader {
  orphanRate(): Promise<OrphanRateSeries | null>;
  weeks(): Promise<ReorgWeeksRead | null>;
}

export type ReorgWeeksRead = ReorgWeekSeries & { asOf: number };

export function reorgHistoryReader(pool: Pool, network: UpgradeNetwork): ReorgHistoryReader {
  const upgrade = orphanRateUpgrade(network);
  const rate = new OptionalRead(() => loadOrphanRate(pool, { upgrade }));
  const weeks = new OptionalRead<ReorgWeeksRead>(async () => {
    const asOf = Math.floor(Date.now() / 1000);
    return { ...(await loadReorgWeeks(pool)), asOf };
  });
  return { orphanRate: () => rate.get(), weeks: () => weeks.get() };
}

/** Four decimals: one orphan in a month of blocks must not print as 0. */
const pct = (span: OrphanRateSpan): number | null => {
  const rate = orphanRatePct(span);
  return rate === null ? null : Math.round(rate * 10_000) / 10_000;
};

const TRAILING_DAYS: Partial<Record<OrphanRateWindow["key"], number>> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
};

/** Whether a window's name reaches back to before this node began observing. */
function startsBeforeObservation(w: OrphanRateWindow, s: OrphanRateSeries): boolean {
  const days = TRAILING_DAYS[w.key];
  if (days !== undefined) return s.observingSince > s.asOf - days * DAY_SECONDS;
  if (w.key === "before-upgrade") return true;
  const activatedAt = s.upgrade?.activatedAt ?? null;
  return activatedAt !== null && s.observingSince > activatedAt;
}

export function toOrphanRate(series: OrphanRateSeries, unknowns: V1Unknowns): V1OrphanRate {
  const { upgrade } = series;
  if (upgrade === null) unknowns["orphanRate.upgrade"] = "nonexistent";
  else if (upgrade.activatedAt === null) unknowns["orphanRate.upgrade.activatedAt"] = "nonexistent";
  return {
    asOf: series.asOf,
    upgrade:
      upgrade === null
        ? null
        : { name: upgrade.name, height: upgrade.height, activatedAt: upgrade.activatedAt },
    windows: series.windows.map((w, i) => {
      if (w.blocks === 0) {
        // A side of the upgrade nobody has watched holds no block; a trailing window always does,
        // so an empty one is blocks we do not hold.
        const why = w.key in TRAILING_DAYS ? "unmeasured" : "nonexistent";
        for (const field of ["ratePct", "firstBlockAt", "lastBlockAt"])
          unknowns[`orphanRate.windows.${i}.${field}`] = why;
      }
      return {
        window: w.key,
        ratePct: pct(w),
        orphans: w.orphans,
        blocks: w.blocks,
        firstBlockAt: w.firstBlockAt,
        lastBlockAt: w.lastBlockAt,
        partial: startsBeforeObservation(w, series),
      };
    }),
    days: series.days.map((d, i) => {
      if (d.blocks === 0) unknowns[`orphanRate.days.${i}.ratePct`] = "unmeasured";
      return {
        day: utcDayFromSeconds(d.timestamp),
        ratePct: pct(d),
        orphans: d.orphans,
        blocks: d.blocks,
        partial: d.partial,
      };
    }),
  };
}

export function toReorgWeeks(series: ReorgWeeksRead, unknowns: V1Unknowns): V1ReorgWeek[] {
  return series.weeks.map((w, i) => {
    if (w.reorgs === 0) unknowns[`weeks.${i}.deepest`] = "nonexistent";
    return {
      weekStart: utcDayFromSeconds(w.timestamp),
      reorgs: w.reorgs,
      deepest: w.reorgs === 0 ? null : w.deepest,
      // The series ends at the running week and starts at the one observation began in.
      partial:
        i === series.weeks.length - 1 ||
        (series.observingSince !== null && w.timestamp < series.observingSince),
    };
  });
}
