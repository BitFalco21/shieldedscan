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
 * Held like any memo, and single-flight. A read that fails is tried again after a pause, so an
 * outage of a costly read is not repeated for every caller; an older value stands until it is too
 * old. A read that finds nothing it may state also takes back what was held. A read that outlasts
 * the wait keeps running and serves the next one, and until then nobody else waits for it.
 */
export class OptionalRead<T> {
  readonly #load: () => Promise<T | null>;
  readonly #memo: Cached<T>;
  #retryAt = 0;
  #waitAgainAt = 0;

  constructor(
    load: () => Promise<T | null>,
    hold: { freshMs: number; staleMs: number } = { freshMs: FRESH_MS, staleMs: STALE_MS },
  ) {
    this.#load = load;
    this.#memo = new Cached<T>(hold.freshMs, { staleMs: hold.staleMs });
  }

  async get(): Promise<T | null> {
    if (Date.now() < this.#waitAgainAt) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        this.#waitAgainAt = Date.now() + RETRY_MS;
        resolve(null);
      }, WAIT_MS);
    });
    try {
      return await Promise.race([this.#memo.get(() => this.#attempt()).catch(() => null), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One read, or a refusal while the last failure is recent. The pause is kept in here because the
   * memo runs this behind a value it still holds, where no caller would see it fail.
   */
  async #attempt(): Promise<T> {
    if (Date.now() < this.#retryAt) throw new Error("the last read brought nothing; waiting");
    let value: T | null;
    try {
      value = await this.#load();
    } catch (error) {
      this.#retryAt = Date.now() + RETRY_MS;
      throw error;
    } finally {
      this.#waitAgainAt = 0;
    }
    if (value === null) {
      this.#retryAt = Date.now() + RETRY_MS;
      this.#memo.clear();
      throw new Error("the read may state nothing");
    }
    return value;
  }
}
