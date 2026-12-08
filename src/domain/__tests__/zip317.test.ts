import { describe, expect, it } from "vitest";
import {
  POOL_NAMES,
  ZIP317_POOL_TERMS,
  compactSizeBytes,
  transparentInputBytes,
  transparentOutputBytes,
  zip317ConventionalFeeZat,
  zip317LogicalActions,
  type Zip317Terms,
} from "@/domain";

const NONE: Zip317Terms = {
  transparentInputBytes: 0,
  transparentOutputBytes: 0,
  sproutJoinSplits: 0,
  saplingSpends: 0,
  saplingOutputs: 0,
  orchardActions: 0,
  ironwoodActions: 0,
};

describe("ZIP 317 logical actions", () => {
  it("prices a P2PKH 1-in-2-out transaction at the two-action floor", () => {
    // A signed P2PKH scriptSig is ~107 bytes; a P2PKH scriptPubKey is 25.
    const terms = {
      ...NONE,
      transparentInputBytes: transparentInputBytes(107),
      transparentOutputBytes: 2 * transparentOutputBytes(25),
    };
    expect(terms.transparentInputBytes).toBe(148);
    expect(terms.transparentOutputBytes).toBe(68);
    expect(zip317LogicalActions(terms)).toBe(2);
    expect(zip317ConventionalFeeZat(zip317LogicalActions(terms))).toBe(10_000);
  });

  it("counts every shielded pool, Ironwood included", () => {
    expect(zip317LogicalActions({ ...NONE, orchardActions: 4, ironwoodActions: 2 })).toBe(6);
    expect(zip317LogicalActions({ ...NONE, saplingSpends: 1, saplingOutputs: 3 })).toBe(3);
    expect(zip317LogicalActions({ ...NONE, sproutJoinSplits: 1 })).toBe(2);
    expect(zip317LogicalActions({ ...NONE, ironwoodActions: 1 })).toBe(1);
  });

  it("charges the grace floor of two actions, never less", () => {
    expect(zip317ConventionalFeeZat(0)).toBe(10_000);
    expect(zip317ConventionalFeeZat(1)).toBe(10_000);
    expect(zip317ConventionalFeeZat(6)).toBe(30_000);
    expect(zip317ConventionalFeeZat(6, 1_000)).toBe(6_000);
  });

  it("takes the larger of the input and output byte terms", () => {
    expect(zip317LogicalActions({ ...NONE, transparentInputBytes: 151 })).toBe(2);
    expect(zip317LogicalActions({ ...NONE, transparentOutputBytes: 35 })).toBe(2);
    expect(
      zip317LogicalActions({ ...NONE, transparentInputBytes: 450, transparentOutputBytes: 34 }),
    ).toBe(3);
  });

  it("sizes the CompactSize prefix at its boundaries", () => {
    expect(compactSizeBytes(252)).toBe(1);
    expect(compactSizeBytes(253)).toBe(3);
    expect(compactSizeBytes(0xffff)).toBe(3);
    expect(compactSizeBytes(0x10000)).toBe(5);
    expect(transparentInputBytes(252)).toBe(36 + 1 + 252 + 4);
    expect(transparentInputBytes(253)).toBe(36 + 3 + 253 + 4);
  });

  it("names a term for every shielded pool", () => {
    for (const pool of POOL_NAMES) expect(ZIP317_POOL_TERMS[pool].length).toBeGreaterThan(0);
  });
});
