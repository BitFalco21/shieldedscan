import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ZNS_MAINNET_VIEWING_KEY, ZnsTracker } from "../../zns";

/** Real captures of the mainnet resolver (81 names, every one a claim). */
const capture = (name: string): unknown =>
  JSON.parse(readFileSync(join(__dirname, "..", "..", "__fixtures__", "zns", name), "utf8"));
/** A registry row or event as the resolver sends it. */
export type Row = Record<string, unknown>;
export const STATUS = capture("mainnet-status.json") as { result: Row };
export const REGISTRY = capture("mainnet-registry.json") as {
  result: { items: Row[]; total: number };
};
export const EVENTS = capture("mainnet-events.json") as {
  result: { events: Row[]; total: number };
};
export const SYNCED = STATUS.result.synced_height as number;
export const NOW_MS = 1_790_000_000_000;

export const item = (name: string): Row => REGISTRY.result.items.find((r) => r.name === name)!;
export const registryOf = (items: Row[]) => ({ result: { items, total: items.length } });
export const eventLogOf = (events: Row[]) => ({ result: { events, total: events.length } });

interface StubOptions {
  /** synced_height per status call, in order; the last repeats. */
  heights?: number[];
  viewingKey?: string;
  /** Registry bodies per list_names call, in order; the last repeats. */
  registries?: unknown[];
  /** Event-log bodies per events call, in order; the last repeats. */
  eventLogs?: unknown[];
}

const nth = <T>(list: T[], i: number): T => list[Math.min(i, list.length - 1)]!;

function stubFetch(opts: StubOptions = {}): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const counts = { status: 0, list_names: 0, events: 0 };
  const fetchStub = (async (_url: string, init?: RequestInit) => {
    const { method } = JSON.parse(String(init?.body)) as { method: keyof typeof counts };
    calls.push(method);
    const i = counts[method]++;
    if (method === "status") {
      return Response.json({
        result: {
          ...STATUS.result,
          synced_height: nth(opts.heights ?? [SYNCED], i),
          viewing_key: opts.viewingKey ?? ZNS_MAINNET_VIEWING_KEY,
        },
      });
    }
    if (method === "events") return Response.json(nth(opts.eventLogs ?? [EVENTS], i));
    return Response.json(nth(opts.registries ?? [REGISTRY], i));
  }) as typeof fetch;
  return { fetch: fetchStub, calls };
}

/** The real tracker over a scripted registry and our chain's view of the transactions it cites. */
export function tracker(
  opts: StubOptions & {
    now?: () => number;
    missing?: string[];
    tip?: number;
    /** Extra txids on our chain, beyond those the captures cite. */
    onChain?: Row[];
    /** While this returns true, every request fails as a network error. */
    down?: () => boolean;
  } = {},
): { t: ZnsTracker; calls: string[]; log: string[] } {
  const { fetch: stub, calls } = stubFetch(opts);
  const f = ((url: string, init?: RequestInit) =>
    opts.down?.()
      ? Promise.reject(new TypeError("fetch failed"))
      : stub(url, init)) as typeof fetch;
  // Our chain's view of every txid the registry cites: its height and a timestamp.
  const heights = new Map(
    [...REGISTRY.result.items, ...EVENTS.result.events, ...(opts.onChain ?? [])].map((r) => [
      r.txid as string,
      { height: r.height as number, timestamp: 1_700_000_000 + (r.height as number) },
    ]),
  );
  for (const txid of opts.missing ?? []) heights.delete(txid);
  const log: string[] = [];
  const t = new ZnsTracker({
    url: "https://zns.test",
    pinnedViewingKey: ZNS_MAINNET_VIEWING_KEY,
    txBlocks: async () => heights,
    tipHeight: async () => opts.tip ?? SYNCED + 3,
    fetch: f,
    now: opts.now ?? (() => NOW_MS),
    log: (m) => log.push(m),
    sleep: async () => {},
  });
  return { t, calls, log };
}
