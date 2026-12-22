import { describe, expect, it, vi } from "vitest";
import type { HttpNodeRpc } from "../node-rpc";
import { ADDRESS_TXIDS_CAP, NodeChainSource } from "../chain-source";

/**
 * `getAddress`'s malformed-vs-outage split, against the node's real error wordings. The catch may
 * absorb only a genuinely malformed identifier (503 is never 404), and it decides by matching the
 * error message. The node's parse errors do not share one wording:
 *
 *   zs1… (valid sapling)   → "-5 parse error: invalid Bech32 encoding"
 *   u1…  (valid unified)   → "-5 parse error: unexpected payload length"
 *
 * Route-level classification keeps shielded addresses away from the node entirely; this pins the
 * remaining layer: a shape-valid but undecodable identifier is a quiet not-found, while a
 * transport failure still rejects.
 */

function rpcThrowing(message: string): HttpNodeRpc {
  const boom = async () => {
    throw new Error(message);
  };
  return { getAddressBalance: boom, getAddressTxids: boom } as unknown as HttpNodeRpc;
}

describe("NodeChainSource.getAddress error split", () => {
  it.each([
    "node RPC getaddressbalance failed: -5 parse error: invalid Bech32 encoding",
    "node RPC getaddressbalance failed: -5 parse error: unexpected payload length",
    "node RPC getaddressbalance failed: -5 parse error: invalid base58",
  ])("absorbs a parse error as not-found: %s", async (message) => {
    const source = new NodeChainSource(rpcThrowing(message));
    await expect(source.getAddress("t1WrongLengthButValidChars")).resolves.toBeUndefined();
  });

  it.each([
    "node RPC getaddressbalance failed: HTTP 503",
    "node RPC getaddressbalance failed: fetch failed",
    "node RPC getaddressbalance failed: The operation was aborted due to timeout",
  ])("propagates an outage rather than dressing it as not-found: %s", async (message) => {
    const source = new NodeChainSource(rpcThrowing(message));
    await expect(source.getAddress("t1JP7PHu72TLi3vhckDkTRbXnRgTRQiz6mA")).rejects.toThrow();
  });
});

describe("NodeChainSource.getAddress with a chain index", () => {
  const ADDR = "t1JP7PHu72TLi3vhckDkTRbXnRgTRQiz6mA";

  function withIndex(balance: { balance: number; received: number }, txids: string[]) {
    const getAddressTxids = vi.fn(async () => {
      throw new Error("the node's whole list must not be asked for");
    });
    const addressTxids = vi.fn(async (_address: string, limit: number) => txids.slice(0, limit));
    const rpc = {
      getAddressBalance: async () => balance,
      getAddressTxids,
    } as unknown as HttpNodeRpc;
    return { source: new NodeChainSource(rpc, { addressTxids }), getAddressTxids, addressTxids };
  }

  it("takes the balance from the node and the capped history from the index", async () => {
    const many = Array.from({ length: ADDRESS_TXIDS_CAP + 5 }, (_, i) => `t${i}`);
    const { source, getAddressTxids, addressTxids } = withIndex({ balance: 5, received: 10 }, many);
    expect(await source.getAddress(ADDR)).toEqual({
      kind: "transparent",
      address: ADDR,
      balanceZat: 5,
      totalReceivedZat: 10,
      totalSentZat: 5,
      txids: many.slice(0, ADDRESS_TXIDS_CAP),
    });
    expect(addressTxids).toHaveBeenCalledWith(ADDR, ADDRESS_TXIDS_CAP);
    expect(getAddressTxids).not.toHaveBeenCalled();
  });

  it("still says a never-used address does not exist, and one paid only zeros does", async () => {
    const unused = withIndex({ balance: 0, received: 0 }, []);
    expect(await unused.source.getAddress(ADDR)).toBeUndefined();
    expect(await unused.source.getAddressBalance(ADDR)).toBeUndefined();
    const zeros = withIndex({ balance: 0, received: 0 }, ["z"]);
    expect(await zeros.source.getAddress(ADDR)).toMatchObject({ balanceZat: 0, txids: ["z"] });
    expect(await zeros.source.getAddressBalance(ADDR)).toMatchObject({ totalReceivedZat: 0 });
    expect(unused.getAddressTxids).not.toHaveBeenCalled();
    expect(zeros.getAddressTxids).not.toHaveBeenCalled();
  });

  it("keeps malformed and outage apart, asking the index nothing about either", async () => {
    const addressTxids = vi.fn(async () => []);
    const malformed = new NodeChainSource(rpcThrowing("-5 parse error: invalid base58"), {
      addressTxids,
    });
    await expect(malformed.getAddress("t1nope")).resolves.toBeUndefined();
    const down = new NodeChainSource(rpcThrowing("fetch failed"), { addressTxids });
    await expect(down.getAddress(ADDR)).rejects.toThrow(/fetch failed/);
    expect(addressTxids).not.toHaveBeenCalled();
  });
});

describe("NodeChainSource.getAddress load bounds", () => {
  const ADDR = "t1JP7PHu72TLi3vhckDkTRbXnRgTRQiz6mA";

  it("shares one node call between concurrent lookups of the same address", async () => {
    let txidCalls = 0;
    const rpc = {
      getAddressBalance: async () => ({ balance: 5, received: 10 }),
      getAddressTxids: async () => {
        txidCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return ["a", "b"];
      },
    } as unknown as HttpNodeRpc;
    const source = new NodeChainSource(rpc);
    await Promise.all(Array.from({ length: 10 }, () => source.getAddress(ADDR)));
    expect(txidCalls).toBe(1);
  });

  it("does not retry a failed history on the node straight away", async () => {
    let txidCalls = 0;
    const rpc = {
      getAddressBalance: async () => ({ balance: 5, received: 10 }),
      getAddressTxids: async () => {
        txidCalls += 1;
        throw new Error(
          "node RPC getaddresstxids failed: The operation was aborted due to timeout",
        );
      },
    } as unknown as HttpNodeRpc;
    const source = new NodeChainSource(rpc);
    await expect(source.getAddress(ADDR)).rejects.toThrow();
    await expect(source.getAddress(ADDR)).rejects.toThrow();
    expect(txidCalls).toBe(1);
  });
});
