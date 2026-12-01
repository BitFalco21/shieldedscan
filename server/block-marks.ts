import { Hono } from "hono";
import type { Pool } from "pg";
import {
  MINING_POOL_LABELS,
  ZAKURA_COINBASE_MARK,
  ZEBRA_COINBASE_MARK,
  type BlockMarkPool,
  type BlockMarks,
  type MarkCounts,
} from "@/domain";
import { Cached } from "./cached";
import "./pg-types";

/**
 * `GET /chain/network/block-marks` — who built the last seven days' blocks, by the node mark in
 * each coinbase (🌸 Zakura, 🦓 Zebra, or neither), per reviewed mining pool, and the same week by
 * week. Token-gated like every `/chain/*` route; one payload for every per-client page.
 *
 * The mark is the coinbase's word about the software that built the block template, and a pool
 * can strip or add it. A pool is named only by its reviewed payout address (`MINING_POOL_LABELS`),
 * never by a tag; a shielded coinbase has no payout address to review and is its own row.
 *
 * The marks are matched in the same order as `minerNodeSoftware`: the blossom first, so a tag
 * carrying both counts once. Cached for ten minutes: the weekly scan reads about nine weeks of
 * blocks, and nothing here moves faster than a block does.
 */

export const BLOCK_MARKS_PATH = "/chain/network/block-marks";
export const BLOCK_MARKS_WINDOW_DAYS = 7;
/** Complete weeks drawn. Nine covers the NU7 activation with a month either side. */
export const BLOCK_MARKS_WEEKS = 9;
const CACHE_MS = 10 * 60_000;
const DAY = 86_400;
const WEEK = 7 * DAY;

/** A committed constant as an SQL literal. Never used for anything a caller supplies. */
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
const HAS_ZAKURA = `strpos(coinbase_tag, ${literal(ZAKURA_COINBASE_MARK)}) > 0`;
const HAS_ZEBRA = `strpos(coinbase_tag, ${literal(ZEBRA_COINBASE_MARK)}) > 0`;
/** NULL tags and tags with neither mark both land in `none`. */
const MARK_SQL = `CASE WHEN ${HAS_ZAKURA} THEN 'zakura' WHEN ${HAS_ZEBRA} THEN 'zebra' ELSE 'none' END`;

/** One row per (payout kind, payout address, mark) over timestamps `[$1, $2)`. */
export const BLOCK_MARK_GROUPS_SQL = `
  SELECT miner_kind, miner_address, ${MARK_SQL} AS mark, count(*)::int AS blocks,
         min(height)::int AS from_height, max(height)::int AS to_height,
         min(timestamp)::bigint AS first_ts, max(timestamp)::bigint AS last_ts
    FROM block
   WHERE timestamp >= $1 AND timestamp < $2
   GROUP BY 1, 2, 3`;

/** One row per complete UTC week (Monday) over timestamps `[$1, $2)`. */
export const BLOCK_MARK_WEEKS_SQL = `
  SELECT to_char(date_trunc('week', to_timestamp(timestamp) AT TIME ZONE 'UTC'), 'YYYY-MM-DD')
           AS week_start,
         count(*)::int AS blocks,
         count(*) FILTER (WHERE ${HAS_ZAKURA})::int AS zakura,
         count(*) FILTER (WHERE ${HAS_ZEBRA} AND NOT ${HAS_ZAKURA})::int AS zebra,
         min(height)::int AS from_height, max(height)::int AS to_height
    FROM block
   WHERE timestamp >= $1 AND timestamp < $2
   GROUP BY 1
   ORDER BY 1`;

type Mark = "zakura" | "zebra" | "none";

const empty = (): MarkCounts => ({ blocks: 0, zakura: 0, zebra: 0, none: 0 });

/** The pool a block's payout belongs to: reviewed address, shielded, or unattributed. */
export function blockMarkPool(kind: string | null, address: string | null): BlockMarkPool {
  if (kind === "shielded") return "shielded";
  const label = address === null ? undefined : MINING_POOL_LABELS[address];
  return label ? label.miningPool : "unattributed";
}

/** The Monday 00:00 UTC that starts the week holding `at`. */
export function weekStartOf(at: number): number {
  const day = Math.floor(at / DAY) * DAY;
  // 1970-01-01 was a Thursday: day index 0 is Thursday, so Monday is (index + 3) mod 7 days back.
  const sinceMonday = (Math.floor(at / DAY) + 3) % 7;
  return day - sinceMonday * DAY;
}

export async function loadBlockMarks(pool: Pool, now: number): Promise<BlockMarks | null> {
  const windowFrom = now - BLOCK_MARKS_WINDOW_DAYS * DAY;
  const weeksTo = weekStartOf(now);
  const weeksFrom = weeksTo - BLOCK_MARKS_WEEKS * WEEK;
  const [groups, weeks, tip] = await Promise.all([
    pool.query<{
      miner_kind: string | null;
      miner_address: string | null;
      mark: Mark;
      blocks: number;
      from_height: number;
      to_height: number;
      first_ts: string | number;
      last_ts: string | number;
    }>(BLOCK_MARK_GROUPS_SQL, [windowFrom, now + 1]),
    pool.query<{
      week_start: string;
      blocks: number;
      zakura: number;
      zebra: number;
      from_height: number;
      to_height: number;
    }>(BLOCK_MARK_WEEKS_SQL, [weeksFrom, weeksTo]),
    pool.query<{ tip: number | null }>(`SELECT max(height)::int AS tip FROM block`),
  ]);
  const tipHeight = tip.rows[0]?.tip ?? null;
  if (tipHeight === null || groups.rows.length === 0) return null;

  const pools = new Map<BlockMarkPool, MarkCounts>();
  const totals = empty();
  let fromHeight = Infinity;
  let toHeight = -Infinity;
  let firstTs = Infinity;
  let lastTs = -Infinity;
  for (const g of groups.rows) {
    const key = blockMarkPool(g.miner_kind, g.miner_address);
    const c = pools.get(key) ?? empty();
    c.blocks += g.blocks;
    c[g.mark] += g.blocks;
    pools.set(key, c);
    totals.blocks += g.blocks;
    totals[g.mark] += g.blocks;
    fromHeight = Math.min(fromHeight, g.from_height);
    toHeight = Math.max(toHeight, g.to_height);
    firstTs = Math.min(firstTs, Number(g.first_ts));
    lastTs = Math.max(lastTs, Number(g.last_ts));
  }
  return {
    windowDays: BLOCK_MARKS_WINDOW_DAYS,
    fromHeight,
    toHeight,
    tipHeight,
    // Over the window's own span, so a slow or a fast week shows as one.
    spacingSeconds: totals.blocks >= 2 ? (lastTs - firstTs) / (totals.blocks - 1) : null,
    totals,
    pools: [...pools.entries()]
      .map(([pool, c]) => ({ pool, ...c }))
      .sort((a, b) => b.blocks - a.blocks || a.pool.localeCompare(b.pool)),
    weeks: weeks.rows.map((w) => ({
      weekStart: w.week_start,
      fromHeight: w.from_height,
      toHeight: w.to_height,
      blocks: w.blocks,
      zakura: w.zakura,
      zebra: w.zebra,
      none: w.blocks - w.zakura - w.zebra,
    })),
    asOf: now,
  };
}

export interface BlockMarksRoutesDeps {
  pool: Pool;
  now?: () => number;
}

export function blockMarksRoutes(deps: BlockMarksRoutesDeps): Hono {
  const app = new Hono();
  const now = deps.now ?? Date.now;
  const cache = new Cached<BlockMarks | null>(CACHE_MS);
  app.get(BLOCK_MARKS_PATH, async (c) => {
    try {
      const marks = await cache.get(() => loadBlockMarks(deps.pool, Math.floor(now() / 1000)));
      if (marks === null) {
        cache.clear();
        return c.json({ error: "no blocks in the window" }, 503);
      }
      return c.json(marks);
    } catch {
      return c.json({ error: "block marks unavailable" }, 503);
    }
  });
  return app;
}
