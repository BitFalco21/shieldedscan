import type { Pool } from "pg";
import { DAY_SECONDS, utcDayFromSeconds } from "@/domain/time";
import { IngestionBehindError, type Pacer } from "./job-pacer";
import { MEMPOOL_WAIT_DEFINITION, computeMempoolWaitDay } from "./mempool-waits";

/**
 * Keeps the `mempool_wait_*` tables current: on start, then every ten minutes, on the primary and
 * mainnet only, where the recorder runs. The first pass computes every day since recording began;
 * later ones the newest three and a few older ones that may still change, behind the host pacer.
 */

/** The newest days recomputed every pass: late blocks, reorgs and late departures change them. */
const RECENT_DAYS = 3;
/**
 * An older day with a transaction still in the mempool is computed again, so it leaves that count
 * once mined or dropped: at most once a day each, because one can be held for weeks, and the
 * longest uncomputed first.
 */
const HELD_RECHECK_SEC = DAY_SECONDS;
export const HELD_RECHECKS_PER_PASS = 5;
const REFRESH_MS = 10 * 60 * 1000;

/**
 * The days to compute, oldest first, because a day starts where the day before it ended: the
 * newest three, and any other missing, not final, under an older definition, or no longer starting
 * right after the day before. Then a few with transactions still held.
 */
export async function mempoolWaitDaysToCompute(pool: Pool, nowSec: number): Promise<number[]> {
  const [start, stored] = await Promise.all([
    pool.query<{ at: string | null }>(
      "SELECT min(started_at)::text AS at FROM mempool_watch_span WHERE polls > 0",
    ),
    pool.query<{
      day: string;
      first_height: number;
      last_height: number;
      done: boolean;
      computed_at: string;
      held: boolean;
    }>(
      `SELECT EXTRACT(EPOCH FROM day)::bigint::text AS day, first_height, last_height,
              final AND definition_version = $1 AS done, computed_at::text AS computed_at,
              EXISTS (SELECT 1 FROM mempool_arrival_daily a
                       WHERE a.day = d.day AND a.still_held > 0) AS held
         FROM mempool_wait_day d`,
      [MEMPOOL_WAIT_DEFINITION],
    ),
  ]);
  const at = start.rows[0]?.at;
  if (at == null) return [];
  const midnight = (sec: number) => Math.floor(sec / DAY_SECONDS) * DAY_SECONDS;
  const today = midnight(nowSec);
  const days = new Map(stored.rows.map((r) => [Number(r.day), r]));
  const due: number[] = [];
  const held: { day: number; computedAt: number }[] = [];
  for (let d = midnight(Number(at)); d <= today; d += DAY_SECONDS) {
    const row = days.get(d);
    const before = days.get(d - DAY_SECONDS);
    const follows =
      row !== undefined && (before === undefined || row.first_height === before.last_height + 1);
    if (d > today - RECENT_DAYS * DAY_SECONDS || !row?.done || !follows) due.push(d);
    else if (row.held && Number(row.computed_at) <= nowSec - HELD_RECHECK_SEC) {
      held.push({ day: d, computedAt: Number(row.computed_at) });
    }
  }
  held.sort((a, b) => a.computedAt - b.computedAt || a.day - b.day);
  return [...due, ...held.slice(0, HELD_RECHECKS_PER_PASS).map((h) => h.day)].sort((a, b) => a - b);
}

export interface MempoolWaitTrackerDeps {
  pool: Pool;
  network: string;
  /** A fresh pacer per pass, so a pass that aborted on a stall starts the next one clean. */
  pacer: () => Pacer;
  log: (m: string) => void;
  now?: () => number;
}

export class MempoolWaitTracker {
  #running = false;
  constructor(private readonly deps: MempoolWaitTrackerDeps) {
    if (deps.network !== "mainnet") {
      throw new Error(`mempool waits are kept on mainnet only (got ${deps.network})`);
    }
  }

  /** One pass. A day that fails is logged and retried by the next pass; the others go on. */
  async refresh(): Promise<{ computed: number; aborted: boolean }> {
    if (this.#running) return { computed: 0, aborted: false };
    this.#running = true;
    const { pool, log } = this.deps;
    const now = this.deps.now ?? Date.now;
    const sec = () => Math.floor(now() / 1000);
    try {
      const pacer = this.deps.pacer();
      try {
        await pacer.preflight();
      } catch (error) {
        if (!(error instanceof IngestionBehindError)) throw error;
        log(`mempool waits: pass skipped, ${error.message}`);
        return { computed: 0, aborted: true };
      }
      const days = await mempoolWaitDaysToCompute(pool, sec());
      let computed = 0;
      for (const d of days) {
        const started = now();
        try {
          await computeMempoolWaitDay(pool, d, sec());
          computed += 1;
        } catch (error) {
          log(`mempool waits: ${utcDayFromSeconds(d)} failed, will retry — ${String(error)}`);
        }
        if ((await pacer.afterUnit(now() - started)) === "abort") {
          log(`mempool waits: paused after ${computed} days, ingestion is behind`);
          return { computed, aborted: true };
        }
      }
      if (days.length > RECENT_DAYS) log(`mempool waits: computed ${computed} days`);
      return { computed, aborted: false };
    } finally {
      this.#running = false;
    }
  }

  start(intervalMs = REFRESH_MS): () => void {
    const run = (): void => {
      void this.refresh().catch((e: unknown) => {
        this.deps.log(`mempool waits: pass failed, will retry — ${String(e)}`);
      });
    };
    run();
    const timer = setInterval(run, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}
