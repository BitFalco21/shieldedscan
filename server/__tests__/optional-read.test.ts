import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OptionalRead } from "../v1/optional-read";

/** A read that must never cost the answer it is added to: neither its status nor its time. */

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("OptionalRead", () => {
  it("shares one load between callers and holds the value", async () => {
    let loads = 0;
    const read = new OptionalRead(async () => (loads += 1));
    expect(await Promise.all([read.get(), read.get(), read.get()])).toEqual([1, 1, 1]);
    expect(await read.get()).toBe(1);
    expect(loads).toBe(1);
  });

  it("is null when the load fails, and asks again only after a pause", async () => {
    let loads = 0;
    let broken = true;
    const read = new OptionalRead(async () => {
      loads += 1;
      if (broken) throw new Error("canceling statement due to statement timeout");
      return "measured";
    });
    expect(await read.get()).toBeNull();
    expect(await read.get()).toBeNull();
    expect(loads, "an outage is not hammered").toBe(1);
    broken = false;
    vi.advanceTimersByTime(31_000);
    expect(await read.get()).toBe("measured");
  });

  it("does not make a caller wait for a slow load, and keeps what that load brings", async () => {
    let finish: (v: string) => void = () => {};
    const read = new OptionalRead(() => new Promise<string>((r) => (finish = r)));
    const first = read.get();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await first).toBeNull();
    finish("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(await read.get()).toBe("late");
  });

  it("does not hold a null for the length of the memo", async () => {
    const values: (number | null)[] = [null, 7];
    const read = new OptionalRead(async () => values.shift() ?? null);
    expect(await read.get()).toBeNull();
    vi.advanceTimersByTime(31_000);
    expect(await read.get()).toBe(7);
  });

  it("keeps an old value through an outage without repeating the read for every caller", async () => {
    let loads = 0;
    let broken = false;
    const read = new OptionalRead(async () => {
      loads += 1;
      if (broken) throw new Error("connection refused");
      return "measured";
    });
    await read.get();
    broken = true;
    vi.advanceTimersByTime(61_000);
    for (let i = 0; i < 20; i += 1) {
      expect(await read.get()).toBe("measured");
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(loads, "one failed refresh, not one per caller").toBe(2);
    vi.advanceTimersByTime(31_000);
    await read.get();
    expect(loads, "tried again after the pause").toBe(3);
  });

  it("makes one caller wait for a hung load, not every caller after it", async () => {
    let loads = 0;
    const read = new OptionalRead(() => ((loads += 1), new Promise<string>(() => {})));
    const first = read.get();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await first).toBeNull();
    let answered: string | null | undefined;
    void read.get().then((v) => (answered = v));
    await vi.advanceTimersByTimeAsync(0);
    expect(answered, "answered at once").toBeNull();
    expect(loads).toBe(1);
  });

  it("drops the old value when the read says it may no longer be stated", async () => {
    const values: (number | null)[] = [7, null];
    const read = new OptionalRead(async () => values.shift() ?? null);
    expect(await read.get()).toBe(7);
    vi.advanceTimersByTime(61_000);
    await read.get();
    await vi.advanceTimersByTimeAsync(0);
    expect(await read.get()).toBeNull();
  });
});
