/**
 * A circuit breaker for the read-only API, shared by every adapter that talks to it.
 *
 * Without it, a dead backend makes every server render wait out its full retry budget, and
 * a waiting render holds a connection for as long as it waits. When `threshold` different routes
 * have failed within `failureMs`, each with no success of its own since, the circuit opens and
 * every call fails at once, with no fetch, for `openMs`; then one probe is let through, and its
 * outcome closes or reopens the circuit.
 *
 * Different routes, because one address or block the API is slow to read says nothing about the
 * rest of it, and repeating that one request must not take every page down. An API that cannot be
 * reached at all says so on any route, so an `unreachable` failure counts every time.
 *
 * A 500 answered to a request that carries a visitor's input is not counted at all: a few crafted
 * inputs on different routes would otherwise close the site to everyone. An API that is really down
 * refuses, hangs or answers 502 to 504, and fails the requests that carry no input too.
 *
 * A success clears its own route only. Next answers some requests from its cache without saying so,
 * so a success on one route is no evidence that an API which has stopped answering is back.
 *
 * What a reader sees does not change: the rejection is classified by `isTransientUpstream`
 * like any outage, and nothing here is cached or a fallback.
 *
 * State is module-scoped, i.e. per server process. It counts failed requests, not
 * failed attempts, so the retries inside one request still run while the circuit is closed
 * and a single stall is absorbed as before.
 */

/** Thrown while the circuit is open. Classified as transient by `isTransientUpstream`. */
export class UpstreamOpenError extends Error {
  constructor(path: string, openForMs: number) {
    super(`chain API circuit open (${Math.ceil(openForMs / 1000)}s left) for ${path}`);
    this.name = "UpstreamOpenError";
  }
}

/** Routes that end in a caller's identifier; every identifier counts as the one route. */
const IDENTIFIER_ROUTE =
  /^(\/chain\/(?:blocks|transactions|addresses|hub-queue|miners\/pools|zns\/name|social\/post)|\/crosschain\/transfers)\/.+$/;

/** The route a request path belongs to: no query, and no identifier. */
export function breakerRoute(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  return pathname.replace(IDENTIFIER_ROUTE, "$1/:id");
}

export interface UpstreamFailure {
  path: string;
  /** The connection itself failed, so no route of this API can answer. */
  unreachable: boolean;
  /** The API answered, with a 500: it is running, and this request is what it could not serve. */
  answered?: boolean;
}

/** Whether a request carries something a visitor can choose: an identifier or a query. */
function carriesInput(path: string): boolean {
  return path.includes("?") || breakerRoute(path).endsWith("/:id");
}

export interface UpstreamBreakerOptions {
  /** Failures on different routes, or failed connections, before the circuit opens. */
  threshold?: number;
  /** How long a failure counts towards the threshold. */
  failureMs?: number;
  /** How long the circuit stays open before one probe is allowed through. */
  openMs?: number;
  /** Test seam for the clock. */
  now?: () => number;
}

export class UpstreamBreaker {
  readonly #threshold: number;
  readonly #failureMs: number;
  readonly #openMs: number;
  readonly #now: () => number;
  /** Recent failures: at most one per route, plus every failed connection. */
  #failures: { route: string; unreachable: boolean; at: number }[] = [];
  #openedAt: number | null = null;
  #probing = false;

  constructor({
    threshold = 3,
    failureMs = 30_000,
    openMs = 30_000,
    // Read the global at call time: binding `Date.now` here would pin the real clock even
    // after a test installs fake timers.
    now = () => Date.now(),
  }: UpstreamBreakerOptions = {}) {
    this.#threshold = threshold;
    this.#failureMs = failureMs;
    this.#openMs = openMs;
    this.#now = now;
  }

  /**
   * Call before a request. Throws `UpstreamOpenError` while the circuit is open; once
   * `openMs` has elapsed it lets exactly one caller through as the probe and keeps refusing
   * the rest until that probe reports back.
   */
  assertClosed(path: string): void {
    if (this.#openedAt === null) return;
    const elapsed = this.#now() - this.#openedAt;
    if (elapsed >= this.#openMs && !this.#probing) {
      this.#probing = true;
      return;
    }
    throw new UpstreamOpenError(path, Math.max(0, this.#openMs - elapsed));
  }

  /**
   * A request completed with any answer that is not a server failure — 200 and 404 alike. While the
   * circuit is open that request is the probe (or was already under way), and it closes the circuit.
   */
  recordSuccess(path: string): void {
    if (this.#openedAt !== null) {
      this.reset();
      return;
    }
    const route = breakerRoute(path);
    this.#failures = this.#failures.filter((failure) => failure.route !== route);
  }

  /** A request exhausted its attempts, or the probe failed. */
  recordFailure({ path, unreachable, answered = false }: UpstreamFailure): void {
    const route = breakerRoute(path);
    const inputOnly = answered && carriesInput(path);
    this.#probing = false;
    if (this.#openedAt !== null) {
      // A probe that asked about one identifier may have failed for its own sake: the window is
      // not renewed, and the next request probes instead.
      if (unreachable || !(inputOnly || route.endsWith("/:id"))) this.#openedAt = this.#now();
      return;
    }
    if (inputOnly) return;
    const at = this.#now();
    this.#failures = this.#failures.filter(
      (failure) =>
        at - failure.at < this.#failureMs &&
        (unreachable || failure.unreachable || failure.route !== route),
    );
    this.#failures.push({ route, unreachable, at });
    if (this.#failures.length >= this.#threshold) this.#openedAt = at;
  }

  /** A request ended without saying anything about the API: if it was the probe, let another go. */
  releaseProbe(): void {
    this.#probing = false;
  }

  /** Forget everything, as a fresh instance would. */
  reset(): void {
    this.#failures = [];
    this.#openedAt = null;
    this.#probing = false;
  }

  /** Test and diagnostics seam. */
  get isOpen(): boolean {
    return this.#openedAt !== null;
  }
}

/** The one API on the one box: every adapter shares one view of its health. */
export const apiBreaker = new UpstreamBreaker();
