import { afterEach, describe, expect, it, vi } from "vitest";

async function configFor(standalone: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_STANDALONE", standalone);
  return (await import("../../../next.config")).default;
}

afterEach(() => vi.unstubAllEnvs());

describe("next.config", () => {
  it("keeps cached API answers in memory on our own server, where a disk fills up", async () => {
    expect((await configFor("1")).experimental?.isrFlushToDisk).toBe(false);
    expect((await configFor(undefined)).experimental).not.toHaveProperty("isrFlushToDisk");
  });
});
