import { describe, expect, it } from "vitest";
import { classifyTxDirection, classifyTxKind } from "@/data/chain/parse";
import {
  ChainShapeError,
  computeFeeZat,
  parseBlock,
  parseTransaction,
  PQ_SCRIPT_TYPE,
  reconcilePoolFlows,
  storedFeeZat,
  type ParsedTransaction,
} from "../parse";
import { decodeCoinbaseData, decodeCoinbaseTag } from "../coinbase-tag";
import { zip317TermsOfRpc } from "../zip317-terms";
import { postQuantumAddress, ZIP317_INPUT_BYTES_PER_ACTION } from "@/domain";
import type { RpcBlock, RpcTransaction } from "../rpc-types";
import b4725999 from "../__fixtures__/block-testnet-4725999.json";
import b4726000 from "../__fixtures__/block-testnet-4726000.json";
import b4727365 from "../__fixtures__/block-testnet-4727365.json";
import b4727531 from "../__fixtures__/block-testnet-4727531.json";
import b4727880 from "../__fixtures__/block-testnet-4727880.json";
import b4728757 from "../__fixtures__/block-testnet-4728757.json";
import b4731184 from "../__fixtures__/block-testnet-4731184.json";

/**
 * NU8 (testnet from 4,726,000), on blocks captured from our testnet node running Zakura 1.9.3:
 * v7 transactions (ZIP 248), post-quantum transparent inputs and outputs, and the v6 transactions
 * still mined beside them. Every assertion here failed on the parser before NU8 support: a v7
 * coinbase was read as a transparent transaction with a negative fee, PQ legs were dropped, and an
 * unshielding to a PQ output was called fully shielded.
 */

const block = (b: unknown): RpcBlock => b as RpcBlock;
const tx = (b: unknown, prefix: string): ParsedTransaction => {
  const found = parseBlock(block(b), "testnet").transactions.find((t) => t.txid.startsWith(prefix));
  if (found === undefined) throw new Error(`no ${prefix}`);
  return found;
};
const rawTx = (b: unknown, prefix: string): RpcTransaction => {
  const found = block(b).tx.find((t) => t.txid.startsWith(prefix));
  if (found === undefined) throw new Error(`no ${prefix}`);
  return structuredClone(found);
};
const deltaOf = (t: RpcTransaction, type: number): number =>
  t.valuePoolDeltas?.find((d) => d.bundleType === type)?.valueZat ?? 0;

describe("a v7 coinbase (ZIP 248)", () => {
  it("is recognised by its coinbase object, with no input", () => {
    const parsed = parseBlock(block(b4726000), "testnet");
    const coinbase = parsed.transactions[0]!;
    expect(coinbase.isCoinbase).toBe(true);
    expect(classifyTxKind(coinbase)).toBe("coinbase");
    expect(coinbase.inputRefs).toEqual([]);
    expect(storedFeeZat(coinbase, 0)).toBeNull();
    expect(computeFeeZat(coinbase, 0)).toBeNull();
    // A coinbase-only block collected no fees, and the coinbase is not a transparent transaction.
    expect(parsed.rollup.transparentTxCount).toBe(0);
    expect(coinbase.coinbaseFeesZat).toBe(0);
  });

  it("names its miner, its tag and its reward", () => {
    const parsed = parseBlock(block(b4727365), "testnet");
    expect(parsed.block.miner).toEqual({
      kind: "transparent",
      address: "tmDtWHVJmEMntzFcS1sErV85NyCeiD5MKxm",
    });
    expect(parsed.block.coinbaseTag).toBe("🌸: bananas for bonsai");
    // Subsidy 26,041,666 less 60% of the 20,000 fee to the NSM, plus the miner's 40%.
    expect(parsed.block.blockRewardZat).toBe(26_049_666);
    expect(parsed.transactions[0]!.coinbaseFeesZat).toBe(20_000);
    expect(parsed.rollup.nsmDeltaZat).toBe(12_000);
  });

  it("paying a post-quantum lock names the lock's own address, on the network asked for", () => {
    const raw = structuredClone(block(b4727365));
    const coinbase = raw.tx[0]!;
    const minerOut = coinbase.vout.reduce((a, b) => (b.valueZat > a.valueZat ? b : a));
    const lock = "ab".repeat(32);
    coinbase.vout = coinbase.vout.filter((o) => o !== minerOut);
    const pay = (scheme: number) => {
      coinbase.pqvout = [
        {
          n: minerOut.n,
          valueZat: minerOut.valueZat,
          parameterSet: "bonsai",
          format: 0,
          scheme,
          commitment: lock,
        },
      ];
      return parseBlock(raw, "testnet");
    };
    const paid = pay(1);
    const address = postQuantumAddress(lock, "testnet");
    expect(address).toMatch(/^tutest1/);
    expect(paid.block.miner).toEqual({ kind: "transparent", address });
    expect(paid.block.blockRewardZat).toBe(26_049_666);
    expect(paid.block.fundingStreams).toEqual(
      parseBlock(block(b4727365), "testnet").block.fundingStreams,
    );

    // A scheme we do not index still counts as value, but no Bonsai address is claimed for it.
    const other = pay(2);
    expect(other.block.miner).toEqual({ kind: "unknown" });
    expect(other.block.blockRewardZat).toBe(26_049_666);
    expect(other.transactions[0]!.outputs.find((o) => o.ordinal === minerOut.n)).toMatchObject({
      pqLock: null,
      scriptType: "pq-scheme-2",
    });
  });

  it("paying Ironwood is a shielded coinbase, its reward the pool's own balance", () => {
    const parsed = parseBlock(block(b4728757), "testnet");
    expect(parsed.block.miner).toEqual({ kind: "shielded" });
    expect(parsed.block.blockRewardZat).toBe(26_050_146);
    expect(classifyTxKind(parsed.transactions[0]!)).toBe("coinbase");
  });

  it("is refused when it states another block's height", () => {
    const raw = structuredClone(block(b4726000));
    raw.tx[0]!.coinbase!.blockHeight = 4_725_999;
    expect(() => parseBlock(raw, "testnet")).toThrow(ChainShapeError);
  });
});

describe("post-quantum transparent legs", () => {
  it("an Ironwood spend to a PQ output is an unshielding, with the node's fee", () => {
    const t = tx(b4727365, "45c33f99");
    expect(t.outputs).toEqual([
      {
        ordinal: 0,
        address: null,
        valueZat: 26_006_666,
        scriptType: PQ_SCRIPT_TYPE,
        pqLock: "4db96e282c4f53a49ac2018f992670ac5ec82f3ccb01595a9ca25d834f43c0bb",
      },
    ]);
    expect(classifyTxKind(t)).toBe("mixed");
    expect(classifyTxDirection(t)).toBe("unshielding");
    expect(t.nodeFeeZat).toBe(20_000);
    expect(computeFeeZat(t, 0)).toBe(20_000);
    expect(storedFeeZat(t, 0)).toBe(20_000);
  });

  it("a PQ-only spend is transparent, its input after the legacy ones", () => {
    const t = tx(b4727531, "2eb05529");
    expect(t.inputRefs).toHaveLength(1);
    expect(t.inputRefs[0]).toMatchObject({ ordinal: 0, pq: true });
    expect(classifyTxKind(t)).toBe("transparent");
    expect(t.nodeFeeZat).toBe(250_000);
  });

  it("keeps every outpoint unique when legacy and PQ legs mix", () => {
    for (const t of parseBlock(block(b4727880), "testnet").transactions) {
      const raw = rawTx(b4727880, t.txid);
      const legacy = raw.vin.length;
      expect(t.inputRefs.filter((r) => r.pq).map((r) => r.ordinal)).toEqual(
        (raw.pqvin ?? []).map((_, i) => legacy + i),
      );
      expect(new Set(t.outputs.map((o) => o.ordinal)).size).toBe(t.outputs.length);
      expect(t.outputs).toHaveLength(raw.vout.length + (raw.pqvout?.length ?? 0));
      if (!t.isCoinbase) expect(t.nodeFeeZat).toBe(-deltaOf(raw, 5));
    }
  });

  it("reconcile on every captured block", () => {
    for (const b of [b4726000, b4727365, b4727531, b4727880, b4728757, b4731184, b4725999]) {
      expect(reconcilePoolFlows(block(b), parseBlock(block(b), "testnet")).ok).toBe(true);
    }
  });
});

describe("v6 after NU8", () => {
  it("still mined, read by the balance equation, with no v7 fields", () => {
    const t = tx(b4731184, "2a242a0e");
    expect(t.version).toBe(6);
    expect(t.nodeFeeZat).toBeNull();
    expect(t.rpcNsmDeltaZat).toBe(0);
    expect(computeFeeZat(t, 0)).toBe(250_000);
    // The v7 coinbase beside it collected exactly that fee.
    expect(tx(b4731184, "6f40dd4b").coinbaseFeesZat).toBe(250_000);
  });

  it("ignores v7-only fields printed on an earlier version, and keeps the balance read", () => {
    // A node release may print these for every version. Below v7 they mean nothing: a throw here
    // would stop the follower on a node upgrade, and reading them would replace the fee.
    const plain = rawTx(b4731184, "2a242a0e");
    const noisy = rawTx(b4731184, "2a242a0e");
    noisy.valuePoolDeltas = [{ bundleType: 5, bundleVariant: 0, valueZat: -1 }];
    noisy.coinbase = {
      blockHeight: 1,
      blockSubsidyZat: 1,
      lockboxDeposits: [],
      coinbaseData: "61",
    };
    noisy.pqvin = [];
    noisy.pqvout = [];
    const read = parseTransaction(noisy, 4_731_184, 0, "h");
    expect(read).toEqual(parseTransaction(plain, 4_731_184, 0, "h"));
    expect(read.isCoinbase).toBe(false);
    expect(computeFeeZat(read, 0)).toBe(250_000);
    expect(zip317TermsOfRpc(noisy)).toEqual(zip317TermsOfRpc(plain));
  });

  it("reads a pre-v7 coinbase by its input even when a coinbase object is printed", () => {
    const before = block(b4725999);
    const noisy = structuredClone(before);
    noisy.tx[0]!.coinbase = {
      blockHeight: 1,
      blockSubsidyZat: 1,
      lockboxDeposits: [],
      coinbaseData: "61",
    };
    noisy.tx[0]!.valuePoolDeltas = [];
    expect(parseBlock(noisy, "testnet")).toEqual(parseBlock(before, "testnet"));
  });
});

describe("a pre-NU8 block parses exactly as before", () => {
  it("leaves every NU8 field at its absent value", () => {
    const parsed = parseBlock(block(b4725999), "testnet");
    for (const t of parsed.transactions) {
      expect(t.rpcNsmDeltaZat).toBe(0);
      expect(t.nodeFeeZat).toBeNull();
      expect(t.coinbaseFeesZat).toBeNull();
      expect(t.transparentDeltaZat).toBeNull();
      expect(t.inputRefs.every((r) => !r.pq)).toBe(true);
      expect(t.outputs.every((o) => o.pqLock === null)).toBe(true);
    }
    expect(parsed.block.miner.kind).toBe("transparent");
    // The node reports `fdldf` unmonitored: no total is stored for it.
    expect(parsed.rollup.poolTotals.fdldf).toBeUndefined();
  });
});

describe("refusals at the parse boundary", () => {
  const ironwood = () => rawTx(b4727365, "45c33f99");

  it("a v7 transaction without valuePoolDeltas", () => {
    const raw = ironwood();
    delete raw.valuePoolDeltas;
    expect(() => parseTransaction(raw, 4_727_365, 0, "h")).toThrow(/without valuePoolDeltas/);
  });

  it("an unknown bundle type or variant", () => {
    const raw = ironwood();
    raw.valuePoolDeltas!.push({ bundleType: 7, bundleVariant: 0, valueZat: 0 });
    expect(() => parseTransaction(raw, 4_727_365, 0, "h")).toThrow(/unknown value pool bundle/);
    const variant = ironwood();
    variant.valuePoolDeltas![0]!.bundleVariant = 1;
    expect(() => parseTransaction(variant, 4_727_365, 0, "h")).toThrow(ChainShapeError);
  });

  it("deltas that do not balance, or a shielded delta that disagrees with its bundle", () => {
    const unbalanced = ironwood();
    unbalanced.valuePoolDeltas![0]!.valueZat += 1;
    expect(() => parseTransaction(unbalanced, 4_727_365, 0, "h")).toThrow(/sum to 1/);
    const disagrees = ironwood();
    disagrees.ironwood!.valueBalanceZat += 1;
    expect(() => parseTransaction(disagrees, 4_727_365, 0, "h")).toThrow(/ironwood delta/);
  });

  it("a version above 7", () => {
    const raw = ironwood();
    raw.version = 8;
    expect(() => parseTransaction(raw, 4_727_365, 0, "h")).toThrow(/above 7/);
  });
});

describe("ZIP 233 removal is a fee term", () => {
  it("is not read as fee", () => {
    // Synthetic: the PQ-only spend, with 1,000 zat of its 250,000 fee instead removed into the
    // NSM. Not yet seen on testnet.
    const raw = rawTx(b4727531, "2eb05529");
    raw.valuePoolDeltas = [
      { bundleType: 0, bundleVariant: 0, valueZat: 250_000 },
      { bundleType: 5, bundleVariant: 0, valueZat: -249_000 },
      { bundleType: 6, bundleVariant: 0, valueZat: -1_000 },
    ];
    const t = parseTransaction(raw, 4_727_531, 0, "h");
    expect(t.rpcNsmDeltaZat).toBe(-1_000);
    expect(t.nodeFeeZat).toBe(249_000);
    // Its PQ input resolves to 25,746,666; its one PQ output is 25,496,666.
    expect(computeFeeZat(t, 25_746_666)).toBe(249_000);
  });

  it("a ZIP 233 bundle paying out of the NSM is refused", () => {
    const raw = rawTx(b4727531, "2eb05529");
    raw.valuePoolDeltas = [
      { bundleType: 0, bundleVariant: 0, valueZat: 250_000 },
      { bundleType: 5, bundleVariant: 0, valueZat: -251_000 },
      { bundleType: 6, bundleVariant: 0, valueZat: 1_000 },
    ];
    expect(() => parseTransaction(raw, 4_727_531, 0, "h")).toThrow(/out of the NSM/);
  });
});

describe("v7 coinbase data", () => {
  it("is not given a height push to skip", () => {
    // `\x03abcd`: legacy decoding drops a leading 1–4 byte push; v7 data has none.
    expect(decodeCoinbaseTag("0361626364")).toBe("d");
    expect(decodeCoinbaseData("0361626364")).toBe("abcd");
  });
});

describe("a tag longer than the cap", () => {
  it("is never cut through the middle of an emoji", () => {
    const hex = Buffer.from("a".repeat(119) + "🦓", "utf8").toString("hex");
    expect(decodeCoinbaseData(hex)).toBe("a".repeat(119));
  });
});

describe("ZIP 317 terms are unmeasured for v7", () => {
  it("returns null for every v7 transaction, and the input term stays the ZIP's", () => {
    for (const b of [b4726000, b4727365, b4727531, b4727880, b4728757]) {
      for (const t of block(b).tx) expect(zip317TermsOfRpc(t)).toBeNull();
    }
    // Zakura's relay policy counts 160 bytes; ZIP 317 says 150, and the dataset measures the ZIP.
    expect(ZIP317_INPUT_BYTES_PER_ACTION).toBe(150);
  });
});
