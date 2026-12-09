import { afterEach, describe, expect, it, vi } from "vitest";
import { coalesced } from "../coalesce";

describe("coalesced", () => {
  afterEach(() => vi.useRealTimers());

  it("runs one fetch for concurrent identical keys", async () => {
    const cache = coalesced<number>(10_000);
    let calls = 0;
    const fetch = () =>
      new Promise<number>((resolve) => {
        calls += 1;
        setTimeout(() => resolve(7), 5);
      });
    const answers = await Promise.all(Array.from({ length: 20 }, () => cache("k", fetch)));
    expect(calls).toBe(1);
    expect(new Set(answers)).toEqual(new Set([7]));
  });

  it("fetches again once the TTL has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const cache = coalesced<number>(10_000);
    let calls = 0;
    const fetch = async () => ++calls;
    expect(await cache("k", fetch)).toBe(1);
    vi.setSystemTime(1_009_999);
    expect(await cache("k", fetch)).toBe(1);
    vi.setSystemTime(1_010_000);
    expect(await cache("k", fetch)).toBe(2);
  });

  it("never stores a failure", async () => {
    const cache = coalesced<number>(10_000);
    let calls = 0;
    const failing = async () => {
      calls += 1;
      throw new Error("down");
    };
    await expect(cache("k", failing)).rejects.toThrow("down");
    await expect(cache("k", failing)).rejects.toThrow("down");
    expect(calls).toBe(2);
    expect(await cache("k", async () => 3)).toBe(3);
  });

  it("holds at most maxKeys answers and evicts the least recently used", async () => {
    const cache = coalesced<string>(60_000, 10);
    const calls = new Map<string, number>();
    const fetch = (key: string) => async () => {
      calls.set(key, (calls.get(key) ?? 0) + 1);
      return key;
    };
    await cache("hot", fetch("hot"));
    await cache("cold", fetch("cold"));
    for (let i = 0; i < 1_000; i++) {
      await cache(`k${i}`, fetch(`k${i}`));
      // Read often, so it stays held while a thousand one-off keys churn past it.
      if (i % 5 === 0) await cache("hot", fetch("hot"));
    }
    await cache("hot", fetch("hot"));
    await cache("cold", fetch("cold"));
    expect(calls.get("hot")).toBe(1);
    expect(calls.get("cold")).toBe(2);
    // The early one-off keys are gone: only the cap's worth of recent ones is held.
    await cache("k0", fetch("k0"));
    expect(calls.get("k0")).toBe(2);
    await cache("k999", fetch("k999"));
    expect(calls.get("k999")).toBe(1);
  });
});
