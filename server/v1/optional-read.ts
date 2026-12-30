import { Cached } from "../cached";

/** Longest a caller waits for the read: past it the answer goes out without the figure. */
const WAIT_MS = 5_000;
/** After a read that brought nothing, how long before another is tried. */
const RETRY_MS = 30_000;
const FRESH_MS = 60_000;
const STALE_MS = 4 * 60_000;

/**
 * A figure added to an answer that is whole without it, so reading it can cost that answer neither
 * its status nor more than a few seconds. Null means it could not be read just now, and the caller
 * says so under `unknowns`.
 *
 * Held like any memo, and single-flight. A read that fails, or finds nothing it may state, is not
 * held: it is tried again after a pause, so an outage of a costly read is not repeated for every
 * caller. A read that outlasts the wait keeps running and serves the next one.
 */
export class OptionalRead<T> {
  readonly #load: () => Promise<T | null>;
  readonly #memo: Cached<T | null>;
  #retryAt = 0;

  constructor(
    load: () => Promise<T | null>,
    hold: { freshMs: number; staleMs: number } = { freshMs: FRESH_MS, staleMs: STALE_MS },
  ) {
    this.#load = load;
    this.#memo = new Cached<T | null>(hold.freshMs, { staleMs: hold.staleMs });
  }

  async get(): Promise<T | null> {
    if (Date.now() < this.#retryAt) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), WAIT_MS);
    });
    try {
      return await Promise.race([this.#read(), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  async #read(): Promise<T | null> {
    const value = await this.#memo.get(this.#load).catch(() => null);
    if (value === null) {
      this.#memo.clear();
      this.#retryAt = Date.now() + RETRY_MS;
    }
    return value;
  }
}
