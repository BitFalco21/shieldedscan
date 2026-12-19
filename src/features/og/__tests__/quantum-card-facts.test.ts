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
      spend: {
        multiple: "33× a legacy spend",
        window: "MEDIAN SIZE, BLOCKS 3,685,000 TO 3,693,877",
      },
      host: "shieldedscan.xyz/quantum",
    });
  });

  it("has no card without a stored split, and drops a comparison it cannot state", () => {
    expect(quantumCardFacts({ ...read, keyStatus: null })).toBeNull();
    expect(quantumCardFacts({ ...read, spendCost: null })?.spend).toBeNull();
  });

  it("takes every figure under the stamp from the one stored split, rounding the share down", () => {
    const status = read.keyStatus!;
    const facts = quantumCardFacts({
      ...read,
      // A live reading at a later tip must not reach the card.
      postQuantum: { ...read.postQuantum!, height: status.height + 50, balanceZat: 1 },
      keyStatus: {
        ...status,
        keyOnChain: { ...status.keyOnChain, zat: Math.ceil(status.transparentPoolZat * 0.55599) },
      },
    })!;
    expect(facts.postQuantum).toBe("128.94 ZEC");
    expect(facts.share).toBe("55.5%");
  });
});
