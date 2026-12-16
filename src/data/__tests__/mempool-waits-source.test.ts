import { beforeEach, describe, expect, it, vi } from "vitest";
import { getMempoolWaits } from "@/fixtures/mempool-waits";
import {
  isMempoolWaits,
  memoisedMempoolWaits,
  resetMempoolWaitsMemo,
} from "../mempool-waits-source";

const good = getMempoolWaits(1_797_750_000);

beforeEach(resetMempoolWaitsMemo);

describe("the mempool waits read", () => {
  it("asks once for many views", async () => {
    const load = vi.fn(async () => good);
    await Promise.all([memoisedMempoolWaits(load), memoisedMempoolWaits(load)]);
    expect(await memoisedMempoolWaits(load)).toEqual(good);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not ask again straight after a failure", async () => {
    const load = vi.fn(async () => Promise.reject(new Error("down")));
    await expect(memoisedMempoolWaits(load)).rejects.toThrow("down");
    await expect(memoisedMempoolWaits(load)).rejects.toThrow();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("refuses a shape it does not know", async () => {
    await expect(memoisedMempoolWaits(async () => ({ from: good.from }))).rejects.toThrow(
      /unrecognised/,
    );
    const { "5000-plus": _gone, ...tiers } = good.byFeeTier;
    for (const bad of [
      null,
      { ...good, to: good.from },
      { ...good, daysFinal: "7" },
      { ...good, overall: { ...good.overall, medianSeconds: "33" } },
      { ...good, byFeeTier: tiers },
      { ...good, arrivalsByFeeTier: undefined },
    ])
      expect(isMempoolWaits(bad)).toBe(false);
    expect(isMempoolWaits(good)).toBe(true);
  });
});
