import { hasDotSegment } from "@/lib/path-segments";
import { isTransientUpstream } from "@/lib/transient-upstream";
import { apiBreaker } from "@/lib/upstream-breaker";
import { NOT_CONFIGURED_HEADER } from "./not-configured";

/**
 * The one HTTP request both API adapters make: bearer-authenticated, retried,
 * breaker-guarded. Both talk to the same API, so they share one retry policy.
 */
export interface ApiRequestConfig {
  baseUrl: string;
  token: string;
}

/**
 * The API's base URL and bearer token, or null when either is unset (the site then runs on
 * fixtures). The trailing slash is stripped so paths never double up.
 */
export function readApiConfig(
  env: Record<string, string | undefined> = process.env,
): ApiRequestConfig | null {
  const baseUrl = env.CROSSCHAIN_API_URL;
  const token = env.EXPLORER_API_TOKEN;
  if (!baseUrl || !token) return null;
  return { baseUrl: baseUrl.replace(/\/$/, ""), token };
}

/** Test seam: the breaker is module state on purpose, and between cases that is noise. */
export function resetApiBreaker(): void {
  apiBreaker.reset();
}

/**
 * The upstream budget: one deadline per request, and another attempt only when the last one
 * provably never reached the API.
 *
 * A request without an answer is never re-issued. Aborting a fetch does not cancel the query
 * behind it, so re-issuing a slow one runs it twice on an API that is slow because it is busy.
 * A slow answer inside the deadline lands; a shorter per-attempt timeout would abort it and run
 * the same query again beside the first.
 *
 * A connection that was never made (refused, no such name) is retried with a growing pause for
 * `CONNECT_RETRY_MS`: replacing the API's container refuses connections for a few seconds, and a
 * slow page is better than a broken one. A connection that broke (reset, closed) may have carried
 * the request to the API first, so it gets one more attempt, as does a 502 (the proxy could not
 * reach the API; it sets no response timeout, so a 502 never means a query still running). A
 * connection that stalls silently cannot be told from a slow query, so it waits out the deadline
 * like one.
 *
 * Retrying cannot fabricate: a shape error propagates on the first attempt (the version-skew
 * tripwire), and an outage still rejects.
 */
const DEADLINE_MS = 9_000;
/** Below this, a retry could not get an answer in time and would only add load. */
const MIN_RETRY_BUDGET_MS = 1_000;
const RETRY_BACKOFF_MS = 100;
/** How long refused connections are retried, and the longest pause between two attempts. */
const CONNECT_RETRY_MS = 7_000;
const MAX_BACKOFF_MS = 1_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Nothing accepted the connection, so the API cannot have seen the request. */
const REFUSED_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);
/** The connection failed later, or silently: the API may have seen the request. */
const BROKEN_CODES = new Set(["ECONNRESET", "EPIPE", "UND_ERR_SOCKET", "UND_ERR_CONNECT_TIMEOUT"]);

type ConnectionFailure = "refused" | "broken";

function errorCode(value: unknown): string | null {
  if (typeof value !== "object" || value === null || !("code" in value)) return null;
  return typeof value.code === "string" ? value.code : null;
}

/**
 * How this fetch failed at the connection, or null when it failed otherwise. Judged by the cause's
 * code rather than the message: Node wraps every network failure as "fetch failed". A
 * multi-address connect reports an AggregateError whose members carry the codes; it was refused
 * only if every address refused.
 */
function connectionFailure(error: unknown): ConnectionFailure | null {
  if (!(error instanceof TypeError)) return null;
  const cause: unknown = error.cause;
  const code = errorCode(cause);
  const members: unknown[] = cause instanceof AggregateError ? cause.errors : [];
  const codes = code !== null ? [code] : members.map((member) => errorCode(member) ?? "");
  if (codes.length > 0 && codes.every((each) => REFUSED_CODES.has(each))) return "refused";
  return codes.some((each) => REFUSED_CODES.has(each) || BROKEN_CODES.has(each)) ? "broken" : null;
}

export async function apiRequest(
  config: ApiRequestConfig,
  path: string,
  revalidate: number,
): Promise<Response> {
  // An identifier must never climb out of the route it was put in (see `hasDotSegment`).
  if (hasDotSegment(path)) throw new Error(`refusing an API path with a dot segment: ${path}`);
  // Refuses at once while the API is known to be down. The breaker counts failed requests,
  // not attempts, so a connection blip is still absorbed by the retry below.
  apiBreaker.assertClosed(path);
  try {
    const res = await attemptRequest(config, path, revalidate);
    // The last attempt hands a 5xx back for the caller to reject on; that is still a failed
    // request as far as the API's health is concerned, unless the API said the source is not
    // configured here: the caller still rejects it, but the API answered.
    if (isNotConfigured(res)) apiBreaker.recordSuccess(path);
    else if (res.status >= 500) {
      apiBreaker.recordFailure({
        path,
        unreachable: res.status === 502,
        answered: res.status === 500,
      });
    }
    return res;
  } catch (err) {
    if (isTransientUpstream(err)) {
      apiBreaker.recordFailure({ path, unreachable: connectionFailure(err) === "refused" });
    } else {
      apiBreaker.releaseProbe();
    }
    throw err;
  }
}

async function attemptRequest(
  config: ApiRequestConfig,
  path: string,
  revalidate: number,
): Promise<Response> {
  const startedAt = Date.now();
  const deadline = startedAt + DEADLINE_MS;
  let retriedOnce = false;
  for (let attempt = 1; ; attempt += 1) {
    const remaining = deadline - Date.now();
    let res: Response;
    try {
      res = await fetch(`${config.baseUrl}${path}`, {
        headers: { authorization: `Bearer ${config.token}` },
        signal: AbortSignal.timeout(remaining),
        next: { revalidate },
      });
    } catch (err) {
      const failure = connectionFailure(err);
      const pause = Math.min(RETRY_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
      const again =
        failure === "refused"
          ? Date.now() + pause - startedAt <= CONNECT_RETRY_MS
          : failure === "broken" && !retriedOnce;
      if (again && canRetry(deadline, pause)) {
        retriedOnce ||= failure === "broken";
        await sleep(pause);
        continue;
      }
      throw err;
    }
    if (res.status === 502 && !retriedOnce && canRetry(deadline, RETRY_BACKOFF_MS)) {
      retriedOnce = true;
      await sleep(RETRY_BACKOFF_MS);
      continue;
    }
    /*
     * Every other status is returned for the caller to interpret: 404 means "does not exist",
     * any other 5xx is rejected by the caller as an outage. 429 is not retried: `/chain/*`
     * with a token is unthrottled, so a 429 there is a real instruction to back off.
     */
    if (res.status < 500) apiBreaker.recordSuccess(path);
    return res;
  }
}

/** A 503 marked `NOT_CONFIGURED_HEADER`: a source this deployment does not have. */
function isNotConfigured(res: Response): boolean {
  // Optional: a hand-built stand-in for a Response may carry no headers.
  return res.status === 503 && res.headers?.get(NOT_CONFIGURED_HEADER) === "1";
}

function canRetry(deadline: number, pauseMs: number): boolean {
  return deadline - Date.now() - pauseMs >= MIN_RETRY_BUDGET_MS;
}
