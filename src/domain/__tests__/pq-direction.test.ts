import { describe, expect, it } from "vitest";
import type { Transaction } from "../transaction";
import { everyKeySigns, pqDirection, pqSideTotals } from "../post-quantum";

const LOCK = "ab".repeat(32);

function tx(
  inputs: { valueZat: number; pq: boolean }[],
  outputs: { valueZat: number; pq: boolean }[],
  isCoinbase = false,
): Transaction {
  const side = (s: { valueZat: number; pq: boolean }) => ({
    address: s.pq ? "tu1example" : "t1example",
    valueZat: s.valueZat,
    ...(s.pq ? { pqLock: LOCK } : {}),
  });
  return {
    txid: "00".repeat(32),
    blockHeight: 1,
    blockHash: null,
    timestamp: 0,
    isCoinbase,
    version: 7,
    sizeBytes: 100,
    lockTime: 0,
    expiryHeight: null,
    rawHex: null,
    feeZat: null,
    bindingSigValid: null,
    transparentInputs: inputs.map(side),
    transparentOutputs: outputs.map(side),
    sprout: null,
    sapling: null,
    orchard: null,
    ironwood: null,
  };
}

describe("pqDirection", () => {
  it("names each way value can move relative to post-quantum coins", () => {
    expect(pqDirection(tx([], [{ valueZat: 5, pq: true }]))).toBe("into");
    expect(pqDirection(tx([{ valueZat: 5, pq: true }], [{ valueZat: 4, pq: false }]))).toBe("out");
    expect(pqDirection(tx([{ valueZat: 5, pq: true }], [{ valueZat: 4, pq: true }]))).toBe(
      "within",
    );
    expect(pqDirection(tx([], [{ valueZat: 5, pq: true }], true))).toBe("mined");
  });

  it("is null for a transaction touching no post-quantum coin", () => {
    expect(pqDirection(tx([{ valueZat: 5, pq: false }], [{ valueZat: 4, pq: false }]))).toBeNull();
    expect(pqDirection(tx([], [{ valueZat: 5, pq: false }], true))).toBeNull();
  });
});

describe("pqSideTotals", () => {
  it("sums only the post-quantum sides", () => {
    const t = tx(
      [
        { valueZat: 7, pq: true },
        { valueZat: 100, pq: false },
      ],
      [
        { valueZat: 3, pq: true },
        { valueZat: 90, pq: false },
      ],
    );
    expect(pqSideTotals(t)).toEqual({ inZat: 7, outZat: 3 });
  });
});

describe("everyKeySigns", () => {
  it("holds for one key and for n of n, not for k of n", () => {
    expect(everyKeySigns({ required: 1, keys: ["a"] })).toBe(true);
    expect(everyKeySigns({ required: 2, keys: ["a", "b"] })).toBe(true);
    expect(everyKeySigns({ required: 2, keys: ["a", "b", "c"] })).toBe(false);
  });
});
