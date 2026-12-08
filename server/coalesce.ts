/**
 * Coalesce concurrent identical reads into one upstream call and hold the answer briefly.
 *
 * Single-flight is the real protection: without it, N simultaneous misses each fan out to the
 * upstream, so N readers share one call whatever N is. Shared by `/chain/blocks`,
 * `/chain/pulse/*` and the cross-chain aggregates so all use one mechanism.
 *
 * At most `maxKeys` answers are held, least recently used evicted first, so a caller varying the
 * key (a cursor, a filter value) cannot grow memory without bound, and keys that are read often
 * stay held while one-off keys churn through. Every key, common or not, still single-flights.
 * A rejected fetch is never stored: the next caller tries again.
 */
export function coalesced<T>(
  ttlMs: number,
  maxKeys = 200,
): (key: string, fetch: () => Promise<T>) => Promise<T> {
  // A Map iterates in insertion order; re-inserting on every hit makes its first key the least
  // recently used.
  const fresh = new Map<string, { at: number; value: T }>();
  const inFlight = new Map<string, Promise<T>>();
  return (key, fetch) => {
    const hit = fresh.get(key);
    if (hit && Date.now() - hit.at < ttlMs) {
      fresh.delete(key);
      fresh.set(key, hit);
      return Promise.resolve(hit.value);
    }
    const running = inFlight.get(key);
    if (running) return running;
    const p = fetch()
      .then((value) => {
        fresh.delete(key);
        fresh.set(key, { at: Date.now(), value });
        for (const oldest of fresh.keys()) {
          if (fresh.size <= maxKeys) break;
          fresh.delete(oldest);
        }
        return value;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, p);
    return p;
  };
}
