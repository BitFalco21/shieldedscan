/**
 * A response cache keyed by query, for the public reads whose answer depends on a window: one
 * load per key at a time (concurrent callers share it), a TTL per entry, oldest evicted past
 * `max`, and a failure never stored — so the next caller retries rather than being served an
 * outage for the length of a TTL.
 *
 * `maxBytes` bounds the cache by the JSON size of what it holds, where one answer can be thousands
 * of times larger than another and a count alone says nothing about memory. An answer larger than
 * the whole bound is served and not kept.
 */
export function createKeyedCache(opts: { now: () => number; max: number; maxBytes?: number }) {
  const cache = new Map<string, { expires: number; body: unknown; bytes: number }>();
  let held = 0;
  const drop = (key: string) => {
    held -= cache.get(key)?.bytes ?? 0;
    cache.delete(key);
  };
  const inflight = new Map<string, Promise<unknown>>();
  /** `ttlMs` may depend on the answer: a window that can no longer change is kept longer. */
  return async function cached<T>(
    key: string,
    ttlMs: number | ((body: T) => number),
    load: () => Promise<T>,
  ): Promise<T> {
    const hit = cache.get(key);
    if (hit && hit.expires > opts.now()) return hit.body as T;
    const running = inflight.get(key);
    if (running) return running as Promise<T>;
    const p = load()
      .then((body) => {
        drop(key);
        const bytes = opts.maxBytes === undefined ? 0 : (JSON.stringify(body)?.length ?? 0);
        cache.set(key, {
          expires: opts.now() + (typeof ttlMs === "function" ? ttlMs(body) : ttlMs),
          body,
          bytes,
        });
        held += bytes;
        while (cache.size > opts.max || held > (opts.maxBytes ?? Infinity)) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          drop(oldest);
        }
        return body;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };
}
