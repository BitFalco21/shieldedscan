import { describe, expect, it, vi } from "vitest";
import { createKeyedCache } from "../v1/keyed-cache";

/** The cache's two bounds: how many answers it holds, and how large they are together. */

const answer = (chars: number) => async () => "x".repeat(chars);

describe("createKeyedCache", () => {
  it("evicts the oldest answers once their total size passes maxBytes", async () => {
    const cached = createKeyedCache({ now: () => 0, max: 100, maxBytes: 250 });
    await cached("a", 1_000, answer(98));
    await cached("b", 1_000, answer(98));
    // The third takes the total past the bound, so the oldest goes and the other two stay.
    await cached("c", 1_000, answer(98));
    const reload = vi.fn(answer(98));
    await cached("b", 1_000, reload);
    await cached("c", 1_000, reload);
    expect(reload).not.toHaveBeenCalled();
    await cached("a", 1_000, reload);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("serves an answer larger than the whole bound without keeping it", async () => {
    const cached = createKeyedCache({ now: () => 0, max: 100, maxBytes: 50 });
    const load = vi.fn(answer(500));
    expect(await cached("big", 1_000, load)).toHaveLength(500);
    await cached("big", 1_000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("counts an answer once when its key is loaded again after expiring", async () => {
    let now = 0;
    const cached = createKeyedCache({ now: () => now, max: 100, maxBytes: 250 });
    for (let i = 0; i < 10; i += 1) {
      await cached("same", 10, answer(98));
      now += 100;
    }
    await cached("other", 1_000, answer(98));
    const reload = vi.fn(answer(98));
    await cached("other", 1_000, reload);
    expect(reload).not.toHaveBeenCalled();
  });
});
