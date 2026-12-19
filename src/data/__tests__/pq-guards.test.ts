import { describe, expect, it } from "vitest";
import type { Transaction } from "@/domain";
import { isPqPolicy, withCheckedPqSpends } from "../shape-guards";

const KEY = "ab".repeat(40);
const tx = {
  txid: "00".repeat(32),
  transparentInputs: [{ address: "tu1x", valueZat: 5, pqLock: "cd".repeat(32) }],
} as unknown as Transaction;
const spend = {
  inputIndex: 0,
  scriptBytes: 7_858,
  signatures: 1,
  policy: { required: 1, keys: [KEY] },
  signed: [true],
  addressSpends: 3,
};

describe("isPqPolicy", () => {
  it("accepts required of distinct 40-byte keys, and nothing else", () => {
    expect(isPqPolicy({ required: 1, keys: [KEY] })).toBe(true);
    expect(isPqPolicy({ required: 2, keys: [KEY] })).toBe(false);
    expect(isPqPolicy({ required: 1, keys: ["abc"] })).toBe(false);
    expect(isPqPolicy({ required: 0, keys: [KEY] })).toBe(false);
  });
});

describe("withCheckedPqSpends", () => {
  it("keeps well-formed details and leaves an absent key absent", () => {
    expect(withCheckedPqSpends({ ...tx, pqSpends: [spend] }).pqSpends).toEqual([spend]);
    expect("pqSpends" in withCheckedPqSpends(tx)).toBe(false);
    expect(withCheckedPqSpends({ ...tx, pqSpends: null }).pqSpends).toBeNull();
  });

  it("reads malformed details as unavailable instead of failing the transaction", () => {
    const bad = (over: object) =>
      withCheckedPqSpends({ ...tx, pqSpends: [{ ...spend, ...over }] } as Transaction).pqSpends;
    expect(bad({ inputIndex: 4 })).toBeNull();
    expect(bad({ signed: [true, false] })).toBeNull();
    expect(bad({ signatures: 2 })).toBeNull();
    expect(bad({ policy: null })).toBeNull(); // a policy-less entry carries no signed list
    expect(
      withCheckedPqSpends({ ...tx, pqSpends: "x" } as unknown as Transaction).pqSpends,
    ).toBeNull();
  });
});
