import type { Pool } from "pg";

/** A reservation further out than this is a bug, not a queue: never wait longer. */
const MAX_WAIT_MS = 60_000;

/**
 * Reserves the next request slot for `venue`, spaced `intervalMs` apart across every process that
 * holds the venue's key, and resolves to how long to wait for it (0 when the slot is free).
 *
 * One upsert, so the reservation is atomic under the row lock and nothing is held while waiting.
 * Times come from the database's clock, the one every process shares. A caller starts when this
 * returns, so two starts can sit one query's latency closer than `intervalMs`: pass an interval
 * with that margin over the venue's limit, as `INTENTS_MIN_INTERVAL_MS` does.
 *
 * A stored instant is never trusted further out than `MAX_WAIT_MS` (a clock step or a bad write
 * would otherwise hold both callers for as long as it is ahead). A failed read resolves to 0: the caller's own limiter still spaces its requests, so an
 * unreachable database costs at worst a collision, never a stalled poller.
 */
export function venueSlot(pool: Pool, venue: string, intervalMs: number): () => Promise<number> {
  let warned = false;
  return async () => {
    try {
      const { rows } = await pool.query<{ wait_ms: string }>(
        `INSERT INTO venue_request_slot AS s (venue, next_at_ms)
         VALUES ($1, (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $2)
         ON CONFLICT (venue) DO UPDATE
           SET next_at_ms = GREATEST(
             LEAST(s.next_at_ms, (extract(epoch FROM clock_timestamp()) * 1000)::bigint + ${MAX_WAIT_MS}) + $2,
             EXCLUDED.next_at_ms
           )
         RETURNING next_at_ms - $2 - (extract(epoch FROM clock_timestamp()) * 1000)::bigint
                   AS wait_ms`,
        [venue, intervalMs],
      );
      const wait = Number(rows[0]?.wait_ms ?? 0);
      return Number.isFinite(wait) ? Math.min(Math.max(wait, 0), MAX_WAIT_MS) : 0;
    } catch (error) {
      if (!warned) {
        warned = true;
        console.warn(`venue slot for ${venue} unavailable, spacing locally only: ${String(error)}`);
      }
      return 0;
    }
  };
}
