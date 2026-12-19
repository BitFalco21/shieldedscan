import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "@/domain";
import { bytesToHex, hexToBytes } from "@/domain/encoding/hex";
import { PQ_SIGNATURE_BYTES, pqCommitment } from "@/domain";
import { pqPolicyOf, pqSpendsOf, resetPqSpendCaches } from "../pq-spends";

/** ZIP 273's worked single-key body and lock. */
const BODY = "28c7dafd90b356690c2fc2e5f89bbe5174172acde07a43fca7707acc43382bdc05806b20424cc28f12ba";
const LOCK = pqCommitment(hexToBytes(BODY));
const OTHER_BODY = BODY.slice(0, -2) + "bb"; // a different body: a different lock
const OTHER_LOCK = pqCommitment(hexToBytes(OTHER_BODY));

const SIG = bytesToHex(new Uint8Array(PQ_SIGNATURE_BYTES).fill(1));
const script = (body: string) => `4d841e${SIG}2a${body}`;

function tx(locks: (string | null)[], blockHeight: number | null = 10): Transaction {
  return {
    txid: "aa".repeat(32),
    blockHeight,
    blockHash: null,
    timestamp: 0,
    isCoinbase: false,
    version: 7,
    sizeBytes: 8_000,
    lockTime: 0,
    expiryHeight: null,
    rawHex: null,
    feeZat: 1,
    bindingSigValid: null,
    transparentInputs: locks.map((lock) =>
      lock === null
        ? { address: "t1x", valueZat: 5 }
        : { address: "tu1x", valueZat: 5, pqLock: lock },
    ),
    transparentOutputs: [{ address: "t1y", valueZat: 4 }],
    sprout: null,
    sapling: null,
    orchard: null,
    ironwood: null,
  };
}

const index = (spendCount: number | null) => ({
  pqLockSummary: vi.fn(async () => (spendCount === null ? null : { spendCount })),
});

beforeEach(() => resetPqSpendCaches());

describe("pqSpendsOf", () => {
  it("is absent for a transaction with no post-quantum input, or with no node to ask", async () => {
    expect(await pqSpendsOf(tx([null]), async () => [], index(1))).toBeUndefined();
    expect(await pqSpendsOf(tx([LOCK]), undefined, index(1))).toBeUndefined();
  });

  it("pairs each post-quantum input with its script, after the legacy inputs", async () => {
    const spends = await pqSpendsOf(tx([null, LOCK]), async () => [script(BODY)], index(3));
    expect(spends).toEqual([
      {
        inputIndex: 1,
        scriptBytes: 7_858,
        signatures: 1,
        policy: { required: 1, keys: [BODY.slice(2, -2)] },
        signed: [true],
        addressSpends: 3,
      },
    ]);
  });

  it("leaves out an input whose script does not hash to its coin's lock", async () => {
    const spends = await pqSpendsOf(
      tx([LOCK, OTHER_LOCK]),
      async () => [script(OTHER_BODY), script(OTHER_BODY)],
      index(1),
    );
    expect(spends?.map((s) => s.inputIndex)).toEqual([1]);
  });

  it("is null when the node's answer does not fit, or cannot be read", async () => {
    expect(await pqSpendsOf(tx([LOCK]), async () => [], index(1))).toBeNull();
    expect(await pqSpendsOf(tx([LOCK]), async () => undefined, index(1))).toBeNull();
    const failing = async (): Promise<string[]> => {
      throw new Error("node down");
    };
    expect(await pqSpendsOf(tx([LOCK]), failing, index(1))).toBeNull();
  });

  it("reads a confirmed transaction's scripts once, its spend counts every time", async () => {
    const scripts = vi.fn(async () => [script(BODY)]);
    const counts = index(2);
    await pqSpendsOf(tx([LOCK]), scripts, counts);
    await pqSpendsOf(tx([LOCK]), scripts, counts);
    expect(scripts).toHaveBeenCalledTimes(1);
    expect(counts.pqLockSummary).toHaveBeenCalledTimes(2);
  });

  it("re-reads a mempool transaction's scripts", async () => {
    const scripts = vi.fn(async () => [script(BODY)]);
    await pqSpendsOf(tx([LOCK], null), scripts, index(0));
    await pqSpendsOf(tx([LOCK], null), scripts, index(0));
    expect(scripts).toHaveBeenCalledTimes(2);
  });

  it("states no spend count it could not read", async () => {
    const spends = await pqSpendsOf(tx([LOCK]), async () => [script(BODY)], index(null));
    expect(spends?.[0]?.addressSpends).toBeNull();
    const failing = { pqLockSummary: async () => Promise.reject(new Error("db down")) };
    expect(
      (await pqSpendsOf(tx([LOCK]), async () => [script(BODY)], failing))?.[0]?.addressSpends,
    ).toBeNull();
  });
});

describe("pqPolicyOf", () => {
  it("reads the policy off the lock's spend, and remembers it", async () => {
    const scripts = vi.fn(async () => [script(OTHER_BODY), script(BODY)]);
    const store = { pqLockSpendTxid: vi.fn(async () => "bb".repeat(32)) };
    const policy = await pqPolicyOf(LOCK, scripts, store);
    expect(policy).toEqual({ required: 1, keys: [BODY.slice(2, -2)] });
    expect(await pqPolicyOf(LOCK, scripts, store)).toEqual(policy);
    expect(scripts).toHaveBeenCalledTimes(1);
  });

  it("is null for a lock never spent from, and when the read fails, without remembering a failure", async () => {
    expect(
      await pqPolicyOf(LOCK, async () => [], { pqLockSpendTxid: async () => null }),
    ).toBeNull();
    const failing = { pqLockSpendTxid: async () => Promise.reject(new Error("db down")) };
    expect(await pqPolicyOf(LOCK, async () => [], failing)).toBeNull();
    const store = { pqLockSpendTxid: async () => "bb".repeat(32) };
    expect(await pqPolicyOf(LOCK, async () => [script(BODY)], store)).not.toBeNull();
  });
});
