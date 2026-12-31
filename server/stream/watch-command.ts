import { API_URL } from "@/lib/network";
import { V1_STREAM_LIMITS } from "../v1/descriptor";
import type { BlockRef, WatchErrorCode, WatchErrorEvent } from "./events";
import { isUnified, needsDecoding, otherNetworkOf, WATCHABLE, watchKeyOf } from "./watch-address";

/** `{"watch": […], "after": {height, hash}, "ref": n}`: the whole list, each time. */
export interface WatchCommand {
  /** What each address's movements are found by, to the address as the client wrote it. */
  names: ReadonlyMap<string, string>;
  after: BlockRef | null;
  ref: number | null;
}

const MAX_REF = Number.MAX_SAFE_INTEGER;

/**
 * Said to the client. The texts are fixed and name a place in the list at most: what was sent may be a
 * viewing key pasted by mistake, and must go nowhere.
 */
export class WatchError extends Error {
  constructor(
    readonly code: WatchErrorCode,
    message: string,
    readonly ref: number | null = null,
  ) {
    super(message);
  }

  get event(): WatchErrorEvent {
    const { code, message, ref } = this;
    return { ...(ref === null ? {} : { ref }), code, message };
  }
}

/** Post-quantum addresses decoded a second, over every client: together they cost at most 4% of a core. */
export class DecodeBudget {
  static readonly PER_SECOND = 50;
  #second = 0;
  #left = 0;

  constructor(private readonly now: () => number) {}

  take(count: number): boolean {
    const second = this.now();
    if (second !== this.#second) {
      this.#second = second;
      this.#left = DecodeBudget.PER_SECOND;
    }
    if (this.#left < count) return false;
    this.#left -= count;
    return true;
  }
}

/** Reads one message. `known` is the list being watched, whose addresses need no second look. */
export function parseWatch(
  text: string,
  known: ReadonlyMap<string, string>,
  budget: DecodeBudget,
): WatchCommand {
  const message = objectOf(text);
  const ref = message.ref ?? null;
  if (ref !== null && !(isCount(ref) && ref <= MAX_REF)) {
    throw new WatchError("invalid_message", "ref must be a whole number");
  }
  const fail = (code: WatchErrorCode, why: string) => new WatchError(code, why, ref);
  if (Object.keys(message).some((key) => key !== "watch" && key !== "after" && key !== "ref")) {
    throw fail("invalid_message", "a message holds watch, and may hold after and ref");
  }
  const { watch, after = null } = message;
  if (!Array.isArray(watch) || !watch.every((entry) => typeof entry === "string")) {
    throw fail("invalid_message", "watch must be a list of addresses");
  }
  if (after !== null && !isBlockRef(after)) {
    throw fail("invalid_message", "after must be a block: its height and its hash");
  }
  return {
    names: namesOf(watch, known, budget, fail),
    after: after === null ? null : { height: after.height, hash: after.hash.toLowerCase() },
    ref,
  };
}

function namesOf(
  addresses: readonly string[],
  known: ReadonlyMap<string, string>,
  budget: DecodeBudget,
  fail: (code: WatchErrorCode, why: string) => WatchError,
): ReadonlyMap<string, string> {
  const { addresses: most, postQuantum } = V1_STREAM_LIMITS.watching;
  if (addresses.length > most) {
    throw fail("too_many_addresses", `at most ${most} addresses can be watched on a connection`);
  }
  if (addresses.filter(isUnified).length > postQuantum) {
    throw fail("too_many_addresses", `at most ${postQuantum} of them can be post-quantum`);
  }
  const keys = new Map([...known].map(([key, name]) => [name, key]));
  if (!budget.take(addresses.filter((a) => needsDecoding(a) && !keys.has(a)).length)) {
    throw fail("busy", "too many post-quantum addresses are being added just now; retry shortly");
  }
  const places = new Map<string, number>();
  const names = new Map<string, string>();
  addresses.forEach((address, i) => {
    const key = keys.get(address) ?? watchKeyOf(address);
    if (key === null) {
      const other = otherNetworkOf(address);
      const why = other === null ? "" : `: it is a ${other} one, for ${API_URL[other]}`;
      throw fail("invalid_address", `entry ${i + 1} of the list is not ${WATCHABLE}${why}`);
    }
    const first = places.get(key);
    if (first !== undefined) {
      throw fail("duplicate_address", `entries ${first} and ${i + 1} are the same address`);
    }
    places.set(key, i + 1);
    names.set(key, address);
  });
  return names;
}

/** `JSON.parse` quotes its input in its errors, so they are never passed on. */
function objectOf(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new WatchError("invalid_message", "a message must be one JSON object");
  }
  return value as Record<string, unknown>;
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

function isBlockRef(value: unknown): value is BlockRef {
  if (typeof value !== "object" || value === null) return false;
  const { height, hash } = value as Record<string, unknown>;
  return isCount(height) && typeof hash === "string" && /^[0-9a-fA-F]{64}$/.test(hash);
}
