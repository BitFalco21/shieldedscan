import { describe, expect, it } from "vitest";
import { getQuantumChainAnalytics } from "@/fixtures/quantum-chain";
import { quantumCardFacts } from "../quantum-card-facts";

describe("quantumCardFacts", () => {
  const read = getQuantumChainAnalytics();

  it("prints the block and day read at, the share and the two figures", () => {
    expect(quantumCardFacts(read)).toMatchObject({
      stamp: "BLOCK 3,693,877 · 19 DEC 2026",
      share: "55.5%",
      postQuantum: "128.94 ZEC",
      spendMultiple: "33× larger",
      host: "shieldedscan.xyz/quantum",
    });
  });

  it("has no card without a stored split, and drops a figure it cannot state", () => {
    expect(quantumCardFacts({ ...read, keyStatus: null })).toBeNull();
    expect(quantumCardFacts({ ...read, spendCost: null, postQuantum: null })).toMatchObject({
      postQuantum: null,
      spendMultiple: null,
    });
  });
});
