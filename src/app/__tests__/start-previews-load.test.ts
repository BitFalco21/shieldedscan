import { afterEach, describe, expect, it, vi } from "vitest";
import { loadStartPreviews } from "@/app/ai-agent/load-start-previews";
import { fixtureDataSource } from "@/data/fixture-source";

/** The previews decorate the console: a failed or slow read costs its own card and nothing else. */
describe("the start cards' reads", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("drops the card of a read that fails or never lands, and keeps the others", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const loading = loadStartPreviews({
      ...fixtureDataSource,
      getMinersOverview: () => Promise.reject(new Error("chain API returned 503 for miners")),
      getSupplyBreakdown: () => new Promise(() => {}),
    });
    await vi.advanceTimersByTimeAsync(2_600);
    const previews = await loading;
    expect(previews["mining-pools"]).toBeNull();
    expect(previews["shielded-now"]).toBeNull();
    expect(previews.largest).not.toBeNull();
    expect(previews["halving-prices"]).not.toBeNull();
    expect(previews["pool-balances"]).not.toBeNull();
    // An outage is not news to the log.
    expect(logged).not.toHaveBeenCalled();
  });

  it("logs a shape it does not know, which no outage explains", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const previews = await loadStartPreviews({
      ...fixtureDataSource,
      getLargestTransactions: () => Promise.reject(new Error("largest transactions: row 0")),
    });
    expect(previews.largest).toBeNull();
    expect(logged).toHaveBeenCalledOnce();
  });
});
