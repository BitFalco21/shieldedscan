import { describe, expect, it } from "vitest";
import {
  feeConventionBucket,
  residualConsistent,
  transparentResidualBytes,
  zip317FromIndex,
  type IndexedTxShape,
} from "../fee-convention";
import {
  TX_LAYOUT_VERIFIED_THROUGH,
  firstUnverifiedUpgradeHeight,
  layoutVerifiedAt,
  nonTransparentBytes,
  overwinteredAt,
} from "../tx-layout";
import { compactSizeBytes } from "../zip317";
import {
  CAPTURED_TXS,
  capturedActions,
  capturedTerms,
  indexedShape,
} from "../__fixtures__/tx-layout";

const SHAPE: IndexedTxShape = {
  version: 5,
  overwintered: true,
  sizeBytes: 0,
  transparentInputs: 0,
  outputsP2pkh: 0,
  outputsP2sh: 0,
  outputsOther: 0,
  sproutJoinSplits: 0,
  saplingSpends: 0,
  saplingOutputs: 0,
  orchardActions: 0,
  ironwoodActions: 0,
};

describe("the captured transactions", () => {
  it("cover every version, both eras, every pool and the CompactSize boundaries", () => {
    const versions = new Set(CAPTURED_TXS.map((t) => t.version));
    expect([...versions].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(CAPTURED_TXS.some((t) => t.sproutJoinSplits > 0 && t.version === 2)).toBe(true); // BCTV14
    expect(CAPTURED_TXS.some((t) => t.sproutJoinSplits > 0 && t.version === 4)).toBe(true); // Groth16
    expect(CAPTURED_TXS.some((t) => t.saplingSpends > 0 && t.version === 4)).toBe(true);
    expect(CAPTURED_TXS.some((t) => t.saplingOutputs > 0 && t.version === 5)).toBe(true);
    expect(CAPTURED_TXS.some((t) => t.orchardActions > 0)).toBe(true);
    expect(CAPTURED_TXS.some((t) => t.ironwoodActions > 0 && t.height < 3_543_405)).toBe(true);
    expect(CAPTURED_TXS.some((t) => t.ironwoodActions > 0 && t.height >= 3_543_405)).toBe(true);
    expect(CAPTURED_TXS.some((t) => "nulldata" in t.outputScriptBytes)).toBe(true);
    expect(CAPTURED_TXS.some((t) => indexedShape(t).transparentInputs >= 65_536 / 8)).toBe(true);
    expect(
      CAPTURED_TXS.some((t) => {
        const s = indexedShape(t);
        return Math.max(s.transparentInputs, s.outputsP2pkh + s.outputsP2sh) >= 253;
      }),
    ).toBe(true);
  });

  it("carry the overwintered flag exactly where the era says", () => {
    for (const t of CAPTURED_TXS) expect(t.overwintered).toBe(overwinteredAt("mainnet", t.height));
  });

  it("name P2PKH and P2SH only for the 25- and 23-byte templates", () => {
    for (const t of CAPTURED_TXS) {
      expect(Object.keys(t.outputScriptBytes.pubkeyhash ?? {}).every((l) => l === "25")).toBe(true);
      expect(Object.keys(t.outputScriptBytes.scripthash ?? {}).every((l) => l === "23")).toBe(true);
    }
  });
});

describe("nonTransparentBytes", () => {
  it("leaves exactly the node's transparent bytes on every captured transaction", () => {
    for (const t of CAPTURED_TXS) {
      const truth = capturedTerms(t);
      expect(transparentResidualBytes(indexedShape(t)), t.txid).toBe(
        truth.transparentInputBytes + truth.transparentOutputBytes,
      );
    }
  });

  it("lays out a pre-Overwinter transaction numbered 3 or 4 as v2", () => {
    const v2 = { ...SHAPE, version: 2, overwintered: false, sproutJoinSplits: 1 };
    expect(nonTransparentBytes({ ...v2, version: 3 })).toBe(nonTransparentBytes(v2));
    expect(nonTransparentBytes({ ...v2, version: 4 })).toBe(nonTransparentBytes(v2));
    // An overwintered v4 is a different layout altogether.
    expect(nonTransparentBytes({ ...v2, version: 4, overwintered: true })).not.toBe(
      nonTransparentBytes(v2),
    );
  });

  it("refuses versions and bundles a layout cannot carry", () => {
    expect(nonTransparentBytes({ ...SHAPE, version: 7 })).toBeNull();
    expect(nonTransparentBytes({ ...SHAPE, version: 0 })).toBeNull();
    expect(
      nonTransparentBytes({ ...SHAPE, version: 1, overwintered: false, sproutJoinSplits: 1 }),
    ).toBeNull();
    expect(nonTransparentBytes({ ...SHAPE, version: 5, ironwoodActions: 1 })).toBeNull();
    expect(nonTransparentBytes({ ...SHAPE, version: 5, sproutJoinSplits: 1 })).toBeNull();
    expect(nonTransparentBytes({ ...SHAPE, version: 3, saplingSpends: 1 })).toBeNull();
    expect(
      nonTransparentBytes({ ...SHAPE, version: 2, overwintered: false, orchardActions: 1 }),
    ).toBeNull();
  });

  it("would catch a 4-byte header error on the captured set (the v4 = 28 slip)", () => {
    const wrong = (t: (typeof CAPTURED_TXS)[number]) => {
      const s = indexedShape(t);
      const r = transparentResidualBytes(s)!;
      return s.version === 4 && s.overwintered ? r - 4 : r;
    };
    const caught = CAPTURED_TXS.filter((t) => {
      const truth = capturedTerms(t);
      return wrong(t) !== truth.transparentInputBytes + truth.transparentOutputBytes;
    });
    expect(caught.length).toBeGreaterThan(0);
  });

  it("matches CompactSize at 253 and 65,536", () => {
    expect(compactSizeBytes(252)).toBe(1);
    expect(compactSizeBytes(253)).toBe(3);
    expect(compactSizeBytes(65_535)).toBe(3);
    expect(compactSizeBytes(65_536)).toBe(5);
  });
});

describe("zip317FromIndex against node truth", () => {
  it("equals the node's count wherever it says exact, and contains it in a range", () => {
    let exact = 0;
    for (const t of CAPTURED_TXS) {
      const r = zip317FromIndex(indexedShape(t));
      const truth = capturedActions(t);
      if (r.kind === "exact") {
        exact += 1;
        expect(r.logicalActions, t.txid).toBe(truth);
      } else if (r.kind === "range") {
        // Only a variable-length output beside inputs leaves the split open.
        const s = indexedShape(t);
        expect(s.transparentInputs > 0 && s.outputsOther > 0).toBe(true);
        expect(truth).toBeGreaterThanOrEqual(r.minActions);
        expect(truth).toBeLessThanOrEqual(r.maxActions);
        expect(r.minActions).toBeLessThan(r.maxActions);
      } else {
        throw new Error(`${t.txid} unmeasured: ${r.reason}`);
      }
    }
    expect(exact).toBeGreaterThan(CAPTURED_TXS.length / 2);
  });

  it("gives exact input and output bytes when one side is known", () => {
    for (const t of CAPTURED_TXS) {
      const s = indexedShape(t);
      if (s.transparentInputs > 0 && s.outputsOther > 0) continue;
      const r = zip317FromIndex(s);
      expect(r.kind).toBe("exact");
      if (r.kind === "exact") expect(r.terms).toEqual(capturedTerms(t));
    }
  });
});

describe("the residual's consistency predicates", () => {
  const v5 = (o: Partial<IndexedTxShape>): IndexedTxShape => ({ ...SHAPE, ...o });
  const withResidual = (s: IndexedTxShape, residual: number) =>
    v5({
      ...s,
      sizeBytes:
        residual +
        nonTransparentBytes(s)! +
        compactSizeBytes(s.transparentInputs) +
        compactSizeBytes(s.outputsP2pkh + s.outputsP2sh + s.outputsOther),
    });

  it("no inputs, no outputs: R = 0", () => {
    const s = v5({ orchardActions: 2 });
    expect(zip317FromIndex(withResidual(s, 0)).kind).toBe("exact");
    expect(zip317FromIndex(withResidual(s, 1))).toEqual({
      kind: "unmeasured",
      reason: "inconsistent",
    });
  });

  it("no inputs, every output P2PKH or P2SH: R = 34·p + 32·s exactly", () => {
    const s = v5({ outputsP2pkh: 2, outputsP2sh: 1, saplingSpends: 1 });
    expect(residualConsistent(s, 100)).toBe(true);
    expect(residualConsistent(s, 99)).toBe(false);
    expect(residualConsistent(s, 101)).toBe(false);
    expect(zip317FromIndex(withResidual(s, 102)).kind).toBe("unmeasured");
  });

  it("otherwise: R ≥ 41·nIn + 9·nOut, and the inputs' bytes are at least 41 each", () => {
    const s = v5({ transparentInputs: 2, outputsP2pkh: 1 });
    // 2 inputs need 82, the P2PKH output 34.
    expect(residualConsistent(s, 116)).toBe(true);
    expect(residualConsistent(s, 115)).toBe(false);
    const other = v5({ transparentInputs: 1, outputsOther: 2 });
    expect(residualConsistent(other, 41 + 18)).toBe(true);
    expect(residualConsistent(other, 41 + 17)).toBe(false);
    const noOut = v5({ transparentInputs: 3 });
    expect(residualConsistent(noOut, 123)).toBe(true);
    expect(residualConsistent(noOut, 122)).toBe(false);
  });

  it("a captured transaction with a missing io row reads inconsistent", () => {
    const t = CAPTURED_TXS.find(
      (x) =>
        indexedShape(x).transparentInputs === 0 &&
        indexedShape(x).outputsP2pkh === 1 &&
        indexedShape(x).outputsOther === 0,
    )!;
    const s = indexedShape(t);
    expect(zip317FromIndex({ ...s, outputsP2pkh: 0 })).toEqual({
      kind: "unmeasured",
      reason: "inconsistent",
    });
  });
});

describe("the last verified upgrade", () => {
  it("is NU7, and the node's next upgrade makes later heights unmodelled", () => {
    expect(TX_LAYOUT_VERIFIED_THROUGH.upgrade).toBe("NU7");
    const ups = [{ activationHeight: 347_500 }, { activationHeight: 3_543_405 }];
    expect(firstUnverifiedUpgradeHeight("mainnet", ups)).toBeNull();
    const next = firstUnverifiedUpgradeHeight("mainnet", [...ups, { activationHeight: 3_800_000 }]);
    expect(next).toBe(3_800_000);
    expect(layoutVerifiedAt(3_799_999, next)).toBe(true);
    expect(layoutVerifiedAt(3_800_000, next)).toBe(false);
    expect(layoutVerifiedAt(5_000_000, null)).toBe(true);
  });
});

describe("feeConventionBucket", () => {
  it("places a fee against 400, 1,000 and 5,000 per action, with two grace actions", () => {
    expect(feeConventionBucket(0, 1)).toBe("zero");
    expect(feeConventionBucket(799, 1)).toBe("below-400");
    expect(feeConventionBucket(800, 2)).toBe("below-1000");
    expect(feeConventionBucket(2_000, 1)).toBe("at-1000");
    expect(feeConventionBucket(2_001, 2)).toBe("below-5000");
    expect(feeConventionBucket(10_000, 2)).toBe("at-5000");
    expect(feeConventionBucket(15_000, 3)).toBe("at-5000");
    expect(feeConventionBucket(10_001, 2)).toBe("above-5000");
    expect(feeConventionBucket(null, 2)).toBeNull();
    expect(feeConventionBucket(-1, 2)).toBeNull();
  });
});
