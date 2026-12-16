import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { optionalRead } from "../optional-read";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("optionalRead", () => {
  it("hands back the value, and null for any failure", async () => {
    expect(await optionalRead(async () => 5, 1_000)).toBe(5);
    expect(await optionalRead(() => Promise.reject(new Error("shape")), 1_000)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after its budget without waiting for the read", async () => {
    const slow = optionalRead(() => new Promise<number>(() => {}), 1_000);
    await vi.advanceTimersByTimeAsync(999);
    let done = false;
    void slow.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await slow).toBeNull();
  });
});
