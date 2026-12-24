import type { Context } from "hono";
import { AdmissionGate } from "../../admission-gate";
import { errorBody } from "../http";

/**
 * How many uncached window queries run at once, and how long a request waits for a turn. An
 * all-history window costs several seconds and runs sub-queries in parallel, so rationing by
 * connection starves every request under load. Admitting whole requests bounds the database at
 * this many heavy queries and refuses the rest before they touch it.
 */
const MAX_CONCURRENT = 2;
const MAX_WAITING = 8;
const MAX_WAIT_MS = 10_000;

/** The admission gate was full: a 503 with Retry-After, never reported as a failure of ours. */
class WindowBusyError extends Error {
  constructor() {
    super("too many window queries are running right now");
    this.name = "WindowBusyError";
  }
}

/** Runs the database work of a cache miss; a cached answer never goes through it. */
export type WindowAdmission = <T>(work: () => Promise<T>) => Promise<T>;

export function createWindowAdmission(concurrent = MAX_CONCURRENT): WindowAdmission {
  const gate = new AdmissionGate(concurrent, MAX_WAITING, MAX_WAIT_MS);
  return async (work) => {
    if ((await gate.acquire()) !== "admitted") throw new WindowBusyError();
    try {
      return await work();
    } finally {
      gate.release();
    }
  };
}

/** The 503 for a request the gate turned away, or null for any other error. */
export function windowBusyResponse(err: Error, c: Context, asOf: number): Response | null {
  if (!(err instanceof WindowBusyError)) return null;
  c.header("Retry-After", "10");
  return c.json(
    errorBody(
      c,
      "upstream_unavailable",
      "busy: other window queries are running; retry in a few seconds (an identical window is answered from cache)",
      asOf,
    ),
    503,
  );
}
