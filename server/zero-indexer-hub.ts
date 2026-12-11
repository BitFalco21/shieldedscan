import { TXID_HEX } from "@/domain/hub-queue";

/**
 * A client to a zero-indexer hub's public lookup, `POST /transaction`
 * (github.com/ShieldedLabs/zero-indexer, `hub/src/server.rs`; the shim's own client is
 * `shim/src/hub.rs`, whose parsing this follows).
 *
 * The request body is the txid's 32 bytes in internal order, i.e. the displayed hex reversed: the
 * hub checks both orders against its queue but forwards the bytes unmodified to its indexer, which
 * reverses them itself. Answers:
 *
 * - `200`, `application/octet-stream`, `x-tx-height: 0`, empty body: in the hub's queue.
 * - `200` with transaction bytes: the hub's own indexer has it (height 0 = its mempool).
 * - `404` whose body is exactly `transaction not found`: unknown. Any other 404 is a hub with
 *   its lookup path closed, a proxy or another server, and is NOT read as "unknown".
 * - Anything else (502 indexer down, 503 too many lookups, a timeout): no answer.
 *
 * Bounded so this explorer cannot multiply lookups against the hub: answers are cached per txid,
 * concurrent asks for one txid share one request, and a global token bucket plus an in-flight cap
 * refuse beyond a small rate WITHOUT contacting the hub. Bodies are read only up to a small cap.
 * Nothing is logged per lookup, so no txid can reach a log: the API logs no request at all.
 */

export type HubAnswer = "queued" | "published" | "unknown" | "unavailable";

/** The hub's not-found body, byte for byte (`NOT_FOUND_BODY` in `shim/src/hub.rs`). */
const NOT_FOUND_BODY = "transaction not found";
const TX_HEIGHT_HEADER = "x-tx-height";
/** Enough to tell an empty body from a transaction, and to compare the not-found text. */
const MAX_BODY_BYTES = 256;

/** How long each answer is reused before the hub is asked again. */
export const HUB_ANSWER_TTL_MS: Record<HubAnswer, number> = {
  // A queued transaction is published within ~25 minutes; a page polls every 15 s.
  queued: 15_000,
  // Published does not go back.
  published: 60_000,
  // It may be submitted a moment later.
  unknown: 10_000,
  // A failed ask is not repeated at once, so a down hub costs one request per window.
  unavailable: 5_000,
};

export interface ZeroIndexerHubOptions {
  /** The hub's origin, e.g. `https://hub.example`. */
  url: string;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  timeoutMs?: number;
  /** Token bucket: requests allowed in a burst, and the sustained rate per second. */
  burst?: number;
  perSecond?: number;
  /** Requests to the hub in flight at once. */
  maxInFlight?: number;
  /** Cached answers kept; the oldest is dropped beyond it. */
  maxCached?: number;
}

/** The txid's bytes in the hub's wire order: hex decoded, then reversed. */
export function hubWireHash(txid: string): Uint8Array<ArrayBuffer> {
  if (!TXID_HEX.test(txid)) throw new TypeError("not a 64-hex txid");
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) bytes[31 - i] = parseInt(txid.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** Reads at most `max` bytes of a body, then stops; `more` says whether anything was left. */
async function readCapped(
  res: Response,
  max: number,
): Promise<{ bytes: Uint8Array; more: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(0), more: false };
  const chunks: Uint8Array[] = [];
  let length = 0;
  let more = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > max) {
        chunks.push(value.subarray(0, max - length));
        length = max;
        more = true;
        break;
      }
      chunks.push(value);
      length += value.length;
    }
  } finally {
    if (more) await reader.cancel().catch(() => undefined);
    else reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return { bytes, more };
}

/** The answer a hub reply carries, by the rules in this module's header. */
export async function classifyHubReply(res: Response): Promise<HubAnswer> {
  const { bytes, more } = await readCapped(res, MAX_BODY_BYTES);
  if (res.status === 200) {
    const octet = (res.headers.get("content-type") ?? "").startsWith("application/octet-stream");
    const height = res.headers.get(TX_HEIGHT_HEADER);
    if (!octet || height === null || !/^\d{1,20}$/.test(height)) return "unavailable";
    const empty = bytes.length === 0 && !more;
    if (!empty) return "published";
    // The queue's answer is height 0 with no bytes; an empty body at a real height is no reply
    // this hub sends.
    return /^0+$/.test(height) ? "queued" : "unavailable";
  }
  if (res.status === 404 && !more && new TextDecoder().decode(bytes) === NOT_FOUND_BODY) {
    return "unknown";
  }
  return "unavailable";
}

export class ZeroIndexerHub {
  readonly #url: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #now: () => number;
  readonly #timeoutMs: number;
  readonly #burst: number;
  readonly #perSecond: number;
  readonly #maxInFlight: number;
  readonly #maxCached: number;
  readonly #cache = new Map<string, { answer: HubAnswer; at: number; expires: number }>();
  readonly #pending = new Map<string, Promise<{ answer: HubAnswer; at: number }>>();
  #tokens: number;
  #refilledAt: number;
  #inFlight = 0;

  constructor(options: ZeroIndexerHubOptions) {
    this.#url = `${options.url.replace(/\/+$/, "")}/transaction`;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#now = options.now ?? Date.now;
    this.#timeoutMs = options.timeoutMs ?? 5_000;
    this.#burst = options.burst ?? 10;
    this.#perSecond = options.perSecond ?? 1;
    this.#maxInFlight = options.maxInFlight ?? 4;
    this.#maxCached = options.maxCached ?? 2_000;
    this.#tokens = this.#burst;
    this.#refilledAt = this.#now();
  }

  /**
   * What the hub says about `txid`, with the instant (ms) that answer was read. Never rejects:
   * every failure is `unavailable`.
   */
  async lookup(txid: string): Promise<{ answer: HubAnswer; at: number }> {
    if (!TXID_HEX.test(txid)) throw new TypeError("not a 64-hex txid");
    const key = txid.toLowerCase();
    const now = this.#now();
    const cached = this.#cache.get(key);
    if (cached && cached.expires > now) return { answer: cached.answer, at: cached.at };
    const pending = this.#pending.get(key);
    if (pending) return pending;
    if (!this.#take(now)) return { answer: "unavailable", at: now };
    const ask = this.#ask(key).finally(() => this.#pending.delete(key));
    this.#pending.set(key, ask);
    return ask;
  }

  /** A token and an in-flight slot, or false: over budget the hub is not contacted at all. */
  #take(now: number): boolean {
    const elapsed = Math.max(0, now - this.#refilledAt) / 1000;
    this.#tokens = Math.min(this.#burst, this.#tokens + elapsed * this.#perSecond);
    this.#refilledAt = now;
    if (this.#inFlight >= this.#maxInFlight || this.#tokens < 1) return false;
    this.#tokens -= 1;
    return true;
  }

  async #ask(key: string): Promise<{ answer: HubAnswer; at: number }> {
    this.#inFlight += 1;
    let answer: HubAnswer;
    try {
      const res = await this.#fetch(this.#url, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: hubWireHash(key),
        signal: AbortSignal.timeout(this.#timeoutMs),
        redirect: "error",
      });
      answer = await classifyHubReply(res);
    } catch {
      answer = "unavailable";
    } finally {
      this.#inFlight -= 1;
    }
    const at = this.#now();
    this.#remember(key, answer, at);
    return { answer, at };
  }

  #remember(key: string, answer: HubAnswer, at: number): void {
    this.#cache.delete(key);
    this.#cache.set(key, { answer, at, expires: at + HUB_ANSWER_TTL_MS[answer] });
    while (this.#cache.size > this.#maxCached) {
      const oldest = this.#cache.keys().next().value;
      if (oldest === undefined) break;
      this.#cache.delete(oldest);
    }
  }
}
