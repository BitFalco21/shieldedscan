import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Transaction } from "@/domain";
import { bytesToHex, hexToBytes } from "@/domain/encoding/hex";
import { PQ_SIGNATURE_BYTES, pqCommitment } from "@/domain";
import { NodeRpcError } from "../node-rpc";
import { nodePqScriptReader, pqPolicyOf, pqSpendsOf, resetPqSpendCaches } from "../pq-spends";

/** ZIP 273's worked single-key body and lock. */
const BODY = "28c7dafd90b356690c2fc2e5f89bbe5174172acde07a43fca7707acc43382bdc05806b20424cc28f12ba";
const LOCK = pqCommitment(hexToBytes(BODY));
const OTHER_BODY = BODY.slice(0, -2) + "bb"; // a different body: a different lock, no template
const OTHER_LOCK = pqCommitment(hexToBytes(OTHER_BODY));
/** A 1-of-2 threshold: not every key signs every spend. */
const K2 = "22".repeat(40);
const ONE_OF_TWO = `${BODY.slice(0, -2)}ba28${K2}bc519c`;
const ONE_OF_TWO_LOCK = pqCommitment(hexToBytes(ONE_OF_TWO));

const SIG = bytesToHex(new Uint8Array(PQ_SIGNATURE_BYTES).fill(1));
const push = (hex: string) => {
  const n = hex.length / 2;
  return (n <= 0x4b ? n.toString(16).padStart(2, "0") : `4c${n.toString(16)}`) + hex;
};
const script = (body: string) => `4d841e${SIG}${push(body)}`;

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
const never = () => new Promise<never>(() => {});

beforeEach(() => resetPqSpendCaches());
afterEach(() => vi.useRealTimers());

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

  it("reports nothing rather than part of a transaction when one script does not pair", async () => {
    const reader = vi.fn(async () => [script(OTHER_BODY), script(OTHER_BODY)]);
    expect(await pqSpendsOf(tx([LOCK, OTHER_LOCK]), reader, index(1))).toBeNull();
    // A confirmed transaction's scripts never change: the answer is kept, the node not asked again.
    expect(await pqSpendsOf(tx([LOCK, OTHER_LOCK]), reader, index(1))).toBeNull();
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("is null when the node's answer does not fit, cannot be read, or leaves a script out", async () => {
    expect(await pqSpendsOf(tx([LOCK]), async () => [], index(1))).toBeNull();
    resetPqSpendCaches();
    expect(await pqSpendsOf(tx([LOCK]), async () => undefined, index(1))).toBeNull();
    resetPqSpendCaches();
    const failing = async (): Promise<string[]> => {
      throw new Error("node down");
    };
    expect(await pqSpendsOf(tx([LOCK]), failing, index(1))).toBeNull();
    resetPqSpendCaches();
    expect(await pqSpendsOf(tx([LOCK]), async () => [""], index(1))).toBeNull();
  });

  it("does not ask a node that just failed again on the next view, and does after a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const reader = vi.fn(async () => [""]);
    await pqSpendsOf(tx([LOCK]), reader, index(1));
    await pqSpendsOf(tx([LOCK]), reader, index(1));
    expect(reader).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    await pqSpendsOf(tx([LOCK]), reader, index(1));
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it("gives up at its deadline when the node never answers", async () => {
    const started = Date.now();
    expect(await pqSpendsOf(tx([LOCK]), never, index(1), 50)).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("keeps the scripts and drops only the spend count when the count never arrives", async () => {
    const stuck = { pqLockSummary: vi.fn(never) };
    const spends = await pqSpendsOf(tx([LOCK]), async () => [script(BODY)], stuck, 50);
    expect(spends?.[0]?.policy?.required).toBe(1);
    expect(spends?.[0]?.addressSpends).toBeNull();
    // A count that ran late is not asked for again on the next view.
    await pqSpendsOf(tx([LOCK]), async () => [script(BODY)], stuck, 50);
    expect(stuck.pqLockSummary).toHaveBeenCalledTimes(1);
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

  it("reads no spend count under k of n, where it bounds no key", async () => {
    const counts = index(5);
    const spends = await pqSpendsOf(
      tx([ONE_OF_TWO_LOCK]),
      async () => [`00${script(ONE_OF_TWO)}`],
      counts,
    );
    expect(spends?.[0]?.policy?.required).toBe(1);
    expect(spends?.[0]?.signed).toEqual([true, false]);
    expect(spends?.[0]?.addressSpends).toBeNull();
    expect(counts.pqLockSummary).not.toHaveBeenCalled();
  });

  it("states no spend count it could not read", async () => {
    const spends = await pqSpendsOf(tx([LOCK]), async () => [script(BODY)], index(null));
    expect(spends?.[0]?.addressSpends).toBeNull();
    resetPqSpendCaches();
    const failing = { pqLockSummary: async () => Promise.reject(new Error("db down")) };
    const read = await pqSpendsOf(tx([LOCK]), async () => [script(BODY)], failing);
    expect(read?.[0]?.addressSpends).toBeNull();
  });
});

describe("pqPolicyOf", () => {
  const spent = { pqLockSpendTxid: vi.fn(async () => "bb".repeat(32)) };

  it("reads the policy off the lock's spend, and remembers it", async () => {
    const scripts = vi.fn(async () => [script(OTHER_BODY), script(BODY)]);
    const policy = await pqPolicyOf(LOCK, scripts, spent);
    expect(policy).toEqual({ required: 1, keys: [BODY.slice(2, -2)] });
    expect(await pqPolicyOf(LOCK, scripts, spent)).toEqual(policy);
    expect(scripts).toHaveBeenCalledTimes(1);
  });

  it("answers null for a body that is no template, distinct from unread", async () => {
    expect(await pqPolicyOf(OTHER_LOCK, async () => [script(OTHER_BODY)], spent)).toBeNull();
  });

  it("is unread for a lock never spent from, and when the read fails or times out", async () => {
    expect(
      await pqPolicyOf(LOCK, async () => [], { pqLockSpendTxid: async () => null }),
    ).toBeUndefined();
    const failing = { pqLockSpendTxid: async () => Promise.reject(new Error("db down")) };
    expect(await pqPolicyOf(LOCK, async () => [], failing)).toBeUndefined();
    resetPqSpendCaches();
    expect(await pqPolicyOf(LOCK, never, spent, 50)).toBeUndefined();
  });

  it("remembers a lock whose spend's scripts do not hash to it", async () => {
    const scripts = vi.fn(async () => [script(OTHER_BODY)]);
    expect(await pqPolicyOf(LOCK, scripts, spent)).toBeUndefined();
    expect(await pqPolicyOf(LOCK, scripts, spent)).toBeUndefined();
    expect(scripts).toHaveBeenCalledTimes(1);
  });
});

describe("nodePqScriptReader", () => {
  it("reads each post-quantum input's script, and nothing for an unknown transaction", async () => {
    const rpc = {
      getRawTransaction: async () => ({
        pqvin: [
          { txid: "x", vout: 0, scriptSig: { hex: "ab" } },
          { txid: "y", vout: 1 },
        ],
      }),
    };
    expect(await nodePqScriptReader(rpc)("t")).toEqual(["ab", ""]);
    const unknown = {
      getRawTransaction: async () =>
        Promise.reject(new NodeRpcError("getrawtransaction", "No such transaction", -5)),
    };
    expect(await nodePqScriptReader(unknown)("t")).toBeUndefined();
  });
});
