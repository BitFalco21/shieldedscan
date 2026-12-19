import { describe, expect, it } from "vitest";
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import { isQuantumChainAnalytics } from "../quantum-chain-shape";

describe("isQuantumChainAnalytics", () => {
  const ok = getQuantumChainAnalytics();

  it("accepts a whole read, and parts that are null", () => {
    expect(isQuantumChainAnalytics(ok)).toBe(true);
    expect(
      isQuantumChainAnalytics({
        keyStatus: null,
        keyShareHistory: [],
        postQuantum: null,
        spendCost: null,
      }),
    ).toBe(true);
  });

  it("accepts the failed parts it knows, and refuses one it does not", () => {
    expect(isQuantumChainAnalytics({ ...ok, failed: ["spendCost"] })).toBe(true);
    expect(isQuantumChainAnalytics({ ...ok, failed: ["everything"] })).toBe(false);
  });

  it("refuses a part that is present but not whole", () => {
    expect(isQuantumChainAnalytics({ ...ok, keyStatus: { ...ok.keyStatus, keyOnChain: {} } })).toBe(
      false,
    );
    expect(
      isQuantumChainAnalytics({ ...ok, postQuantum: { ...ok.postQuantum, grain: "week" } }),
    ).toBe(false);
    expect(
      isQuantumChainAnalytics({ ...ok, spendCost: { ...ok.spendCost, window: undefined } }),
    ).toBe(false);
    const { keyShareHistory: _omit, ...rest } = ok;
    expect(isQuantumChainAnalytics(rest)).toBe(false);
  });
});
