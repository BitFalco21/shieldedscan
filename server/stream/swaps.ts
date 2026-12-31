import type { V1Transfer } from "../v1/dto";
import type { SwapEvent } from "./events";

/** Swaps this recent, by the venue's own time, are watched for news. All but a few reach us sooner. */
export const SWAP_WINDOW_SEC = 3 * 86_400;
/** A row can become visible long after the moment written in it: the write waits for its turn. */
export const SWAP_WRITE_SLACK_SEC = 15 * 60;
/** Most swaps announced per read: a flood is spread out rather than pushing clients off. */
export const MAX_SWAPS_PER_READ = 200;
/** Two of our writers scale the same dollars and may differ in the last digit: no news. */
const SAME_DOLLARS = 1e-9;

export interface SwapsRead {
  swaps: V1Transfer[];
  /** When each venue we follow last answered our poller. */
  venues: { venue: string; lastSuccessAt: number }[];
}

/**
 * Which swaps of each read are news: completed ones never told, and those told whose figures changed.
 * The first read after a start only marks what was there before us.
 */
export class SwapTracker {
  /** As last told, by id. */
  readonly #known = new Map<string, V1Transfer>();
  /** News not told yet, as last read. */
  readonly #waiting = new Map<string, V1Transfer>();
  #windowStart = 0;
  #readAt: number | null = null;

  get backlog(): number {
    return this.#waiting.size;
  }

  /** The rows the next read needs. The window never moves back, or a clock set back would repeat old ones. */
  bounds(now: number): { from: number; writtenSince: number } {
    this.#windowStart = Math.max(this.#windowStart, now - SWAP_WINDOW_SEC);
    const writtenSince = this.#readAt === null ? 0 : this.#readAt - SWAP_WRITE_SLACK_SEC;
    return { from: this.#windowStart, writtenSince };
  }

  /** The swaps to announce now, oldest first. */
  accept(swaps: readonly V1Transfer[], now: number): SwapEvent[] {
    const first = this.#readAt === null;
    this.#readAt = now;
    for (const swap of swaps) {
      const known = this.#known.get(swap.id);
      if (known === undefined && swap.status !== "completed") this.#waiting.delete(swap.id);
      else if (first) this.#known.set(swap.id, swap);
      else if (known !== undefined && isSame(known, swap)) this.#waiting.delete(swap.id);
      else this.#waiting.set(swap.id, swap);
    }
    for (const [id, { timestamp }] of this.#known) {
      if (timestamp < this.#windowStart && !this.#waiting.has(id)) this.#known.delete(id);
    }
    return [...this.#waiting.values()]
      .sort((a, b) => a.timestamp - b.timestamp || (a.id < b.id ? -1 : 1))
      .slice(0, MAX_SWAPS_PER_READ)
      .map((swap) => {
        const revised = this.#known.has(swap.id);
        this.#waiting.delete(swap.id);
        this.#known.set(swap.id, swap);
        return { ...swap, revised };
      });
  }
}

/** Every published field equal, dollars to one part in a thousand million. */
export function isSame(a: V1Transfer, b: V1Transfer): boolean {
  const dollars = ({ legs }: V1Transfer) => [legs.zcash.usdAtSwap, legs.counterpart.usdAtSwap];
  const rest = (swap: V1Transfer) =>
    JSON.stringify(swap, (key, value: unknown) =>
      key === "usdAtSwap" && typeof value === "number" ? 0 : value,
    );
  const [x, y] = [dollars(a), dollars(b)];
  return rest(a) === rest(b) && x.every((usd, i) => closeTo(usd, y[i]!));
}

const closeTo = (a: number | null, b: number | null): boolean =>
  a === b || (a !== null && b !== null && Math.abs(a - b) <= SAME_DOLLARS * Math.abs(a));
