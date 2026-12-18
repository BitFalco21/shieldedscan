import { describe, expect, it } from "vitest";
import { MemoryStorePort } from "../crosschain-store";
import { v1Routes } from "../v1/routes";
import type { ChainIndexStore } from "../chain-index-store";

/**
 * `/v1/addresses/{tu…}` for a post-quantum address (ZIP 273): answered from the chain index by the
 * lock the address encodes, with its own shape, and its history paged by that lock.
 */
const PQ =
  "tu1p8asl6jmwygq5uxklyuwunnv83fxrntnvxy2w32c6m665nepqp5rs8ttezzv4f2emkkthn3jylg98n2lfvkl37rk";
const LOCK = "36978e25b8c6e43786f921668dc4ac7b1add7dbd779a63f95ce66774ee5a3ca7";

function app(summary: Awaited<ReturnType<ChainIndexStore["pqLockSummary"]>>) {
  const locks: string[] = [];
  const chainIndex = {
    pqLockSummary: async () => summary,
    listTransactionsByPqLock: async (lock: string) => {
      locks.push(lock);
      return { items: [], nextCursor: null, prevCursor: null };
    },
  } as unknown as ChainIndexStore;
  return {
    locks,
    app: v1Routes({ store: new MemoryStorePort(), enabledProtocols: {}, chainIndex }),
  };
}

describe("/v1/addresses for a post-quantum address", () => {
  it("states balance, counts, spends and its first and last block", async () => {
    const { app: api } = app({
      tip: 3_689_000,
      receivedZat: 19_236_540,
      sentZat: 19_036_540,
      txCount: 9,
      spendCount: 5,
      first: { height: 3_687_457, timestamp: 1 },
      last: { height: 3_687_564, timestamp: 2 },
    });
    const res = await api.request(`/v1/addresses/${PQ}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      kind: "post-quantum",
      address: PQ,
      pqLock: LOCK,
      balanceZat: 200_000,
      totalReceivedZat: 19_236_540,
      totalSentZat: 19_036_540,
      txCount: 9,
      spendCount: 5,
      firstSeen: { height: 3_687_457, timestamp: 1 },
    });
  });

  it("says a never-paid address has no first or last block, rather than omitting them", async () => {
    const { app: api } = app({
      tip: 3_689_000,
      receivedZat: 0,
      sentZat: 0,
      txCount: 0,
      spendCount: 0,
      first: null,
      last: null,
    });
    const body = (await (await api.request(`/v1/addresses/${PQ}`)).json()) as Record<
      string,
      unknown
    >;
    expect(body.firstSeen).toBeNull();
    expect(body.unknowns).toEqual({ firstSeen: "nonexistent", lastSeen: "nonexistent" });
  });

  it("pages its history by the lock", async () => {
    const { app: api, locks } = app(null);
    const res = await api.request(`/v1/addresses/${PQ}/transactions`);
    expect(res.status).toBe(200);
    expect(locks).toEqual([LOCK]);
  });
});
