import { beforeEach, describe, expect, it } from "vitest";
import type { Transaction } from "@/domain";
import { PQ_SIGNATURE_BYTES } from "@/domain";
import { bytesToHex } from "@/domain/encoding/hex";
import type { ChainIndexStore } from "../chain-index-store";
import type { NodeChainSource } from "../chain-source";
import { chainRoutes } from "../chain-routes";
import { resetPqSpendCaches } from "../pq-spends";

/**
 * The private routes attach what a post-quantum spend's script shows: the transaction route each
 * input's details, the address route the lock's spending policy. The fixture is mainnet's own: the
 * key and lock of tu1p8asl…, whose spend 7bfd9bf5… revealed the single-key body.
 */
const PQ =
  "tu1p8asl6jmwygq5uxklyuwunnv83fxrntnvxy2w32c6m665nepqp5rs8ttezzv4f2emkkthn3jylg98n2lfvkl37rk";
const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";
const KEY = "496ee0d851db3a0d24efaaee84cc479747e166d436366d56aeafbcbe74a42e07558a0c184fb06185";
const SCRIPT = `4d841e${bytesToHex(new Uint8Array(PQ_SIGNATURE_BYTES))}2a28${KEY}ba`;
const SPEND_TXID = "7bfd9bf527ed2f28e4d958ac6d3db0015fa3774092e54947daa56d2904c12b27";

const tx: Transaction = {
  txid: SPEND_TXID,
  blockHeight: 3_687_500,
  blockHash: null,
  timestamp: 0,
  isCoinbase: false,
  version: 7,
  sizeBytes: 17_159,
  lockTime: 0,
  expiryHeight: null,
  rawHex: null,
  feeZat: 12_000,
  bindingSigValid: null,
  transparentInputs: [{ address: PQ, valueZat: 8_915_270, pqLock: LOCK }],
  transparentOutputs: [{ address: PQ, valueZat: 100_000, pqLock: LOCK }],
  sprout: null,
  sapling: null,
  orchard: null,
  ironwood: { actions: 2, valueBalanceZat: 8_803_270 },
};

const chainIndex = {
  getTransaction: async () => tx,
  pqLockSummary: async () => ({
    tip: 10,
    receivedZat: 9_015_270,
    sentZat: 8_915_270,
    txCount: 2,
    spendCount: 1,
    first: null,
    last: null,
  }),
  pqLockSpendTxid: async () => SPEND_TXID,
} as unknown as ChainIndexStore;

const source = {} as unknown as NodeChainSource;
const routes = (pqScripts?: (txid: string) => Promise<string[] | undefined>) =>
  chainRoutes(source, { chainIndex, ...(pqScripts ? { pqScripts } : {}) });

beforeEach(() => resetPqSpendCaches());

describe("post-quantum spend details on the private routes", () => {
  it("attaches each post-quantum input's details to a transaction", async () => {
    const app = routes(async () => [SCRIPT]);
    const body = (await (
      await app.request(`/chain/transactions/${SPEND_TXID}`)
    ).json()) as Transaction;
    expect(body.pqSpends).toEqual([
      {
        inputIndex: 0,
        scriptBytes: 7_858,
        signatures: 1,
        policy: { required: 1, keys: [KEY] },
        signed: [true],
        addressSpends: 1,
      },
    ]);
  });

  it("sends no details when there is no node to read them from", async () => {
    const app = routes();
    const body = await (await app.request(`/chain/transactions/${SPEND_TXID}`)).json();
    expect("pqSpends" in body).toBe(false);
  });

  it("sends null when the node cannot answer", async () => {
    const app = routes(async () => {
      throw new Error("node down");
    });
    const body = (await (
      await app.request(`/chain/transactions/${SPEND_TXID}`)
    ).json()) as Transaction;
    expect(body.pqSpends).toBeNull();
  });

  it("never holds the page for a node that does not answer", async () => {
    const app = routes(() => new Promise<never>(() => {}));
    const started = Date.now();
    const res = await app.request(`/chain/transactions/${SPEND_TXID}`);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Transaction).pqSpends).toBeNull();
    expect(Date.now() - started).toBeLessThan(4_000);
  }, 10_000);

  it("omits an address's policy when it could not be read", async () => {
    const app = routes(async () => {
      throw new Error("node down");
    });
    const body = await (await app.request(`/chain/addresses/${PQ}`)).json();
    expect("policy" in body).toBe(false);
    expect(body.spendCount).toBe(1);
  });

  it("gives a spent-from address its policy", async () => {
    const app = routes(async () => [SCRIPT]);
    const body = await (await app.request(`/chain/addresses/${PQ}`)).json();
    expect(body.policy).toEqual({ required: 1, keys: [KEY] });
    expect(body.spendCount).toBe(1);
  });
});
