import { describe, expect, it } from "vitest";
import type { RpcBlock } from "@/data/chain/rpc-types";
import type { HttpNodeRpc } from "../node-rpc";
import { NodeChainSource } from "../chain-source";
import realBlock from "@/data/chain/__fixtures__/block-3426950.json";

/**
 * A transaction outside the index has its inputs resolved on the node, one source transaction
 * each. A transaction with thousands of inputs (cheap to broadcast into the mempool) must be
 * refused before any of those fetches start, never resolved in full and never served partially.
 */
const template = realBlock as unknown as RpcBlock;
const spender = template.tx.find((tx) => tx.vin.some((v) => "txid" in v && v.txid))!;
const WIDE = "ab".repeat(32);

function rpcWith(inputs: number) {
  let sourceFetches = 0;
  const wide = {
    ...spender,
    txid: WIDE,
    vin: Array.from({ length: inputs }, (_, i) => ({
      ...spender.vin[0],
      txid: i.toString(16).padStart(64, "0"),
      vout: 0,
    })),
  };
  const rpc = {
    getRawTransaction: (txid: string) => {
      if (txid === WIDE) return Promise.resolve(wide);
      sourceFetches += 1;
      return Promise.resolve({
        ...spender,
        txid,
        vout: [{ n: 0, valueZat: 1_000, scriptPubKey: { addresses: ["t1src"] } }],
      });
    },
  } as unknown as HttpNodeRpc;
  return { rpc, fetches: () => sourceFetches };
}

describe("resolving a wide transaction on the node", () => {
  it("refuses one with too many source transactions, before fetching any", async () => {
    const { rpc, fetches } = rpcWith(5_000);
    await expect(new NodeChainSource(rpc).getTransaction(WIDE)).rejects.toThrow();
    expect(fetches()).toBe(0);
  });

  it("costs a pending wide transaction its own row, not the whole mempool page", async () => {
    const { rpc } = rpcWith(5_000);
    const other = "cd".repeat(32);
    const listing = Object.assign(rpc, {
      getRawMempoolVerbose: () =>
        Promise.resolve({ [WIDE]: { time: 2, size: 1, fee: 0 }, [other]: { time: 1, size: 1 } }),
    });
    const resolve = listing.getRawTransaction.bind(listing);
    listing.getRawTransaction = ((txid: string) =>
      txid === other
        ? Promise.resolve({ ...spender, txid, vin: [], vout: [] })
        : resolve(txid)) as typeof listing.getRawTransaction;
    const page = await new NodeChainSource(listing).listMempool(1, 10);
    expect(page.items.map((item) => item.transaction.txid)).toEqual([other]);
    expect(page.tooWide).toBe(1);
  });

  it("still resolves an ordinary one in full", async () => {
    const { rpc, fetches } = rpcWith(20);
    const tx = await new NodeChainSource(rpc).getTransaction(WIDE);
    expect(tx?.transparentInputs).toHaveLength(20);
    expect(fetches()).toBe(20);
  });
});
