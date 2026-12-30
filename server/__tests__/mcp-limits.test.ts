import { describe, expect, it } from "vitest";
import { ExpensiveToolLimiter, forwardedClient } from "../mcp-limits";
import { V1_EXPENSIVE_LIMITS, V1_TOR_CEILINGS } from "../v1/descriptor";

describe("ExpensiveToolLimiter", () => {
  it("widens an address many people share, and not the ceiling over everyone", () => {
    const path = "/v1/addresses/t1abc/activity";
    const allowed = (factor: number) => {
      let t = 60_000_000;
      const limiter = new ExpensiveToolLimiter(() => t);
      let n = 0;
      for (let i = 0; i < 50; i += 1) {
        if (limiter.take(path, "a", factor) === 0) n += 1;
        t += 1_000;
      }
      return n;
    };
    expect(allowed(1)).toBe(10);
    expect(allowed(3)).toBe(30);
  });

  it("knows which paths are expensive", () => {
    expect(ExpensiveToolLimiter.groupOf("/v1/addresses/t1abc/activity?from=a")).toBe(
      "addressWindows",
    );
    expect(ExpensiveToolLimiter.groupOf("/v1/analytics/activity")).toBe("windowedAnalytics");
    expect(ExpensiveToolLimiter.groupOf("/v1/blocks")).toBe("blockList");
    expect(ExpensiveToolLimiter.groupOf("/v1/names/shieldedscan")).toBe("nameLookups");
    expect(ExpensiveToolLimiter.groupOf("/v1/blocks/3428150")).toBeNull();
    expect(ExpensiveToolLimiter.groupOf("/v1/transactions")).toBeNull();
  });

  it("refuses past one caller's per-minute allowance, and counts callers apart", () => {
    let t = 1_000_000;
    const limiter = new ExpensiveToolLimiter(() => t);
    const { events } = V1_EXPENSIVE_LIMITS.addressWindows.perIpSustained;
    const path = "/v1/addresses/t1abc/activity";
    for (let i = 0; i < events; i += 1) {
      t += 1_000; // stay under the per-second burst
      expect(limiter.take(path, "a")).toBe(0);
    }
    expect(limiter.take(path, "a")).toBeGreaterThan(0);
    expect(limiter.take(path, "b")).toBe(0);
    expect(limiter.take("/v1/transactions", "a")).toBe(0);
  });

  it("caps everyone together at the global ceiling", () => {
    const t = 5_000_000;
    const limiter = new ExpensiveToolLimiter(() => t);
    const { events } = V1_EXPENSIVE_LIMITS.addressWindows.globalCeiling;
    let refused = 0;
    for (let i = 0; i < events + 5; i += 1) {
      if (limiter.take("/v1/addresses/t1x/extremes", `client-${i}`) > 0) refused += 1;
    }
    expect(refused).toBe(5);
  });

  it("gives callers over Tor a ceiling of their own, which leaves everyone else's alone", () => {
    const limiter = new ExpensiveToolLimiter(() => 5_000_000);
    const path = "/v1/addresses/t1x/extremes";
    let served = 0;
    for (let i = 0; i < 500; i += 1) {
      if (limiter.take(path, `fc00:dead:beef:4dad::${i.toString(16)}`) === 0) served += 1;
    }
    expect(served).toBe(V1_TOR_CEILINGS.addressWindows);
    let others = 0;
    for (let i = 0; i < 500; i += 1) if (limiter.take(path, `203.0.113.${i}`) === 0) others += 1;
    expect(others).toBe(V1_EXPENSIVE_LIMITS.addressWindows.globalCeiling.events);
  });

  it("keys on the address Caddy added, not one the client claimed", () => {
    expect(forwardedClient("6.6.6.6, 203.0.113.9")).toBe("203.0.113.9");
    expect(forwardedClient(undefined)).toBe("unknown");
  });
});
