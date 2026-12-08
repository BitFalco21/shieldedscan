import { afterEach, describe, expect, it, vi } from "vitest";
import type { CrossChainNarrowing } from "@/domain";
import { crosschainRoutes, narrowingFromQuery, narrowingKey } from "../crosschain-routes";
import { MemoryStorePort } from "../crosschain-store";

/** Every query parameter the narrowing reads, each set to a value that survives parsing. */
const EVERY_PARAM: Record<string, string> = {
  protocol: "near-intents",
  direction: "in",
  source: "BTC,ETH",
  destination: "SOL",
  chain: "DOGE",
  min: "10000",
  minZec: "5",
};

/** A store whose shared reads are counted, and slow enough that concurrent requests overlap. */
function countingStore() {
  const store = new MemoryStorePort();
  const calls = { countFiltered: 0, volume: 0, flows: 0, aggregate: 0, listedChains: 0 };
  const seen: CrossChainNarrowing[] = [];
  const slow = <T>(v: Promise<T>) => new Promise<T>((r) => setTimeout(() => r(v), 5));
  const real = {
    countFiltered: store.countFiltered.bind(store),
    volume: store.volume.bind(store),
    flows: store.flows.bind(store),
    aggregate: store.aggregate.bind(store),
    listedChains: store.listedChains.bind(store),
  };
  store.countFiltered = (o) => {
    calls.countFiltered += 1;
    seen.push(o ?? {});
    return slow(real.countFiltered(o));
  };
  store.volume = () => {
    calls.volume += 1;
    return slow(real.volume());
  };
  store.flows = (d) => {
    calls.flows += 1;
    return slow(real.flows(d));
  };
  store.aggregate = (f, g) => {
    calls.aggregate += 1;
    return slow(real.aggregate(f, g));
  };
  store.listedChains = () => {
    calls.listedChains += 1;
    return slow(real.listedChains());
  };
  return { store, calls, seen, app: crosschainRoutes(store) };
}

type App = ReturnType<typeof crosschainRoutes>;
const get = (app: App, path: string) => app.request(path);

describe("narrowingKey", () => {
  it("changes when any single field of the parsed narrowing changes or is dropped", () => {
    const full = narrowingFromQuery(EVERY_PARAM);
    // Pinned, so a field added to the parser has to be added to EVERY_PARAM and is checked below.
    expect(Object.keys(full).sort()).toEqual(
      [
        "counterpartChains",
        "destinationChains",
        "direction",
        "minUsdAtSwap",
        "minZecZat",
        "protocol",
        "sourceChains",
      ].sort(),
    );
    const base = narrowingKey(full);
    for (const field of Object.keys(full)) {
      const without: Record<string, unknown> = { ...full };
      delete without[field];
      expect(narrowingKey(without), `${field} dropped`).not.toBe(base);
      expect(narrowingKey({ ...full, [field]: ["X"] }), `${field} changed`).not.toBe(base);
    }
  });

  it("ignores spelling, order and unknown parameters", () => {
    expect(narrowingKey(narrowingFromQuery({ source: "eth,btc", bogus: "1" }))).toBe(
      narrowingKey(narrowingFromQuery({ source: "BTC,ETH" })),
    );
  });
});

describe("cross-chain aggregates are shared", () => {
  afterEach(() => vi.useRealTimers());

  it("runs one count for many concurrent identical requests", async () => {
    const { app, calls } = countingStore();
    const answers = await Promise.all(
      Array.from({ length: 30 }, () => get(app, "/crosschain/transfers-count?direction=in")),
    );
    expect(answers.every((r) => r.status === 200)).toBe(true);
    expect(calls.countFiltered).toBe(1);
  });

  it("counts each distinct narrowing separately, and forwards it whole", async () => {
    const { app, calls, seen } = countingStore();
    await get(app, "/crosschain/transfers-count");
    for (const [param, value] of Object.entries(EVERY_PARAM)) {
      await get(app, `/crosschain/transfers-count?${param}=${value}`);
    }
    expect(calls.countFiltered).toBe(1 + Object.keys(EVERY_PARAM).length);
    await get(app, `/crosschain/transfers-count?${new URLSearchParams(EVERY_PARAM).toString()}`);
    expect(seen.at(-1)).toEqual(narrowingFromQuery(EVERY_PARAM));
  });

  it("counts again once the TTL has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_800_000_000_000);
    const { app, calls } = countingStore();
    await get(app, "/crosschain/transfers-count");
    vi.setSystemTime(1_800_000_019_000);
    await get(app, "/crosschain/transfers-count");
    expect(calls.countFiltered).toBe(1);
    vi.setSystemTime(1_800_000_020_000);
    await get(app, "/crosschain/transfers-count");
    expect(calls.countFiltered).toBe(2);
  });

  it("does not cache a failed count", async () => {
    const { app, store, calls } = countingStore();
    const working = store.countFiltered;
    store.countFiltered = async () => {
      calls.countFiltered += 1;
      throw new Error("database unavailable");
    };
    expect((await get(app, "/crosschain/transfers-count")).status).toBe(500);
    store.countFiltered = working;
    expect((await get(app, "/crosschain/transfers-count")).status).toBe(200);
    expect(calls.countFiltered).toBe(2);
  });

  it("stays bounded and keeps serving the common view under many distinct narrowings", async () => {
    const { app, calls } = countingStore();
    await get(app, "/crosschain/transfers-count");
    for (let batch = 0; batch < 20; batch++) {
      await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          get(app, `/crosschain/transfers-count?min=${10_000 + batch * 100 + i}`),
        ),
      );
      await get(app, "/crosschain/transfers-count");
    }
    expect(calls.countFiltered).toBe(2_001);
    const before = calls.countFiltered;
    await get(app, "/crosschain/transfers-count");
    expect(calls.countFiltered).toBe(before);
    // The earliest one-off narrowing was evicted rather than held forever.
    await get(app, "/crosschain/transfers-count?min=10000");
    expect(calls.countFiltered).toBe(before + 1);
  });

  it("runs one volume, one flows per window, one aggregate per key and one chain list", async () => {
    const { app, calls } = countingStore();
    const many = (path: string) => Promise.all(Array.from({ length: 10 }, () => get(app, path)));
    await many("/crosschain/volume");
    await many("/crosschain/flows?days=30");
    await many("/crosschain/flows");
    await many("/crosschain/aggregate?protocol=maya&groupBy=chain&from=2026-07-01");
    await many("/crosschain/aggregate?protocol=maya&groupBy=month&from=2026-07-01");
    await many("/crosschain/aggregate?protocol=maya&groupBy=chain&from=2026-08-01");
    await many("/crosschain/chains");
    expect(calls).toEqual({
      countFiltered: 0,
      volume: 1,
      flows: 2,
      aggregate: 3,
      listedChains: 1,
    });
  });
});
