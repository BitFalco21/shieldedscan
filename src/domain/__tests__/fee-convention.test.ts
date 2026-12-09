import { describe, expect, it } from "vitest";
import {
  feeConventionBucket,
  residualConsistent,
  transparentActionRange,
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

/** A v5 transparent-only shape whose residual is exactly `residual`. */
function withResidual(
  residual: number,
  nIn: number,
  outputs: { p2pkh?: number; p2sh?: number; other?: number },
): IndexedTxShape {
  const shape: IndexedTxShape = {
    ...SHAPE,
    transparentInputs: nIn,
    outputsP2pkh: outputs.p2pkh ?? 0,
    outputsP2sh: outputs.p2sh ?? 0,
    outputsOther: outputs.other ?? 0,
  };
  const nOut = shape.outputsP2pkh + shape.outputsP2sh + shape.outputsOther;
  const sizeBytes =
    nonTransparentBytes(shape)! + compactSizeBytes(nIn) + compactSizeBytes(nOut) + residual;
  return { ...shape, sizeBytes };
}

const transparentCount = (inBytes: number, outBytes: number) =>
  Math.max(Math.ceil(inBytes / 150), Math.ceil(outBytes / 34));

/** Every split of the range, counted: the truth the search must agree with. */
function bruteRange(residual: number, lo: number, hi: number) {
  let min = Infinity;
  let max = -Infinity;
  for (let o = lo; o <= hi; o += 1) {
    const c = transparentCount(residual - o, o);
    min = Math.min(min, c);
    max = Math.max(max, c);
  }
  return { minActions: min, maxActions: max };
}

describe("the action range when outputs vary in length beside inputs", () => {
  it("finds the true least count across a plateau (5 inputs, a P2PKH and an OP_RETURN)", () => {
    // 740 bytes of inputs read 5 actions; the outputs 34 + 47 read 3. The count plateaus at 6
    // just left of where the output term overtakes, which a search on the count reads as its floor.
    const r = zip317FromIndex(withResidual(740 + 34 + 47, 5, { p2pkh: 1, other: 1 }));
    expect(r.kind).toBe("range");
    if (r.kind !== "range") return;
    expect(r.minActions).toBeLessThanOrEqual(5);
    expect(r.minActions).toBe(bruteRange(740 + 34 + 47, 34 + 9, 740 + 34 + 47 - 5 * 41).minActions);
  });

  it("is a range, not exact, when the count dips between equal ends", () => {
    // 10 inputs of 43 bytes and a 98-byte OP_RETURN: truth 3, both ends 4.
    const residual = 430 + 98;
    const r = zip317FromIndex(withResidual(residual, 10, { other: 1 }));
    expect(r.kind).toBe("range");
    if (r.kind !== "range") return;
    expect(r.minActions).toBeLessThanOrEqual(transparentCount(430, 98));
    expect(r.maxActions).toBeGreaterThanOrEqual(transparentCount(430, 98));
  });

  it("contains the truth for multi-input deposits of every common shape", () => {
    for (let nIn = 1; nIn <= 14; nIn += 1) {
      for (const perInput of [147, 148, 149, 180, 297]) {
        for (const opReturn of [9, 20, 43, 47, 75, 83, 98, 120, 230]) {
          for (const p2pkh of [0, 1, 2]) {
            const inBytes = nIn * perInput;
            const outBytes = 34 * p2pkh + opReturn;
            const shape = withResidual(inBytes + outBytes, nIn, { p2pkh, other: 1 });
            const r = zip317FromIndex(shape);
            const truth = transparentCount(inBytes, outBytes);
            const label = `${nIn} × ${perInput} in, ${p2pkh} P2PKH + ${opReturn}`;
            if (r.kind === "exact") expect(r.logicalActions, label).toBe(truth);
            else if (r.kind === "range") {
              expect(r.minActions, label).toBeLessThanOrEqual(truth);
              expect(r.maxActions, label).toBeGreaterThanOrEqual(truth);
            } else throw new Error(`${label}: ${r.reason}`);
          }
        }
      }
    }
  });

  it("agrees with counting every split, over random residuals and bounds", () => {
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let i = 0; i < 4_000; i += 1) {
      const residual = 50 + next(6_000);
      const lo = next(residual);
      const hi = lo + next(residual - lo + 1);
      expect(transparentActionRange(residual, lo, hi), `${residual} [${lo}, ${hi}]`).toEqual(
        bruteRange(residual, lo, hi),
      );
    }
  });

  it("is exact only when every split gives one count", () => {
    // Inputs at their 41-byte floor and a 9-byte OP_RETURN leave one split.
    const exact = zip317FromIndex(withResidual(41 + 34 + 9, 1, { p2pkh: 1, other: 1 }));
    expect(exact.kind).toBe("exact");
    if (exact.kind === "exact") expect(exact.logicalActions).toBe(2);
    // A wider split whose ends agree but whose middle does not stays a range.
    const residual = 430 + 98;
    const brute = bruteRange(residual, 9, residual - 410);
    expect(brute.minActions).toBeLessThan(brute.maxActions);
    expect(zip317FromIndex(withResidual(residual, 10, { other: 1 })).kind).toBe("range");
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
