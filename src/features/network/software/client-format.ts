import { MINING_POOLS, releaseLine, type BlockMarkPool, type MiningPoolId } from "@/domain";

/**
 * Formatting for the per-client node pages, on top of `lib/format` and `net-format`. Every date is
 * UTC, so a render never depends on the machine it ran on.
 */

/** "5 Dec" from unix seconds. */
export function formatDayMonth(timestamp: number): string {
  return new Date(timestamp * 1000).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
  });
}

/** "30 Nov 22:05 UTC" from unix seconds: the instant a figure was read at. */
export function formatReadInstant(timestamp: number): string {
  return `${formatDayMonth(timestamp)} ${new Date(timestamp * 1000).toISOString().slice(11, 16)} UTC`;
}

/** "5 Dec" from a `YYYY-MM-DD` UTC day. */
export function formatIsoDay(day: string): string {
  return formatDayMonth(Date.parse(`${day}T00:00:00Z`) / 1000);
}

/** Whole days to a stop, at the measured pace: "~4 days", "under a day". */
export function formatDaysAhead(seconds: number): string {
  const days = seconds / 86_400;
  if (days < 1) return "under a day";
  return `~${Math.round(days)} ${Math.round(days) === 1 ? "day" : "days"}`;
}

/** A pool row's name: the reviewed pool's own, or what the row is. */
export function blockMarkPoolName(pool: BlockMarkPool | string): string {
  if (pool === "unattributed") return "Unattributed";
  if (pool === "shielded") return "Shielded coinbase";
  return pool in MINING_POOLS ? MINING_POOLS[pool as MiningPoolId].name : pool;
}

/** "1.9.0-rc2, 1.8.x, 1.7.0": a line with several releases folded to `major.minor.x`. */
export function summariseVersions(versions: readonly string[]): string {
  const lines = new Map<string, string[]>();
  for (const v of versions) {
    const key = /-/.test(v) ? v : (releaseLine(v) ?? v);
    lines.set(key, [...(lines.get(key) ?? []), v]);
  }
  return [...lines.entries()]
    .map(([line, list]) => (list.length > 1 ? `${line}.x` : list[0]!))
    .join(", ");
}
