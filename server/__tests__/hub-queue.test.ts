import { describe, expect, it, vi } from "vitest";
import type { HubQueueStatus } from "@/domain";
import { MemoryStorePort } from "../crosschain-store";
import { type HubQueueReader, hubQueueReader, hubQueueRoutes } from "../hub-queue";
import { type V1ChainPort, v1Routes } from "../v1/routes";
import type { HubAnswer } from "../zero-indexer-hub";

const TXID = "ab".repeat(32);

function hubSaying(answer: HubAnswer) {
  return { lookup: vi.fn(async () => ({ answer, at: 1_800_000_000_000 })) };
}

describe("the reader asks the hub only on the not-found path", () => {
  it("answers queued with the next batch, an estimate from our tip", async () => {
    const hub = hubSaying("queued");
    const read = hubQueueReader({
      hub,
      known: async () => false,
      tipHeight: async () => 3_700_015,
    });
    expect(await read(TXID.toUpperCase())).toEqual({
      txid: TXID,
      state: "queued",
      nextFlushHeight: 3_700_020,
      blocksToFlush: 5,
      tipHeight: 3_700_015,
      checkedAt: 1_800_000_000,
    });
    expect(hub.lookup).toHaveBeenCalledWith(TXID);
  });

  it("the next batch above a tip already on a boundary is the following one", async () => {
    const read = hubQueueReader({
      hub: hubSaying("queued"),
      known: async () => false,
      tipHeight: async () => 3_700_020,
    });
    expect((await read(TXID)).nextFlushHeight).toBe(3_700_080);
  });

  it("states no batch for any other answer", async () => {
    for (const answer of ["published", "unknown", "unavailable"] as const) {
      const read = hubQueueReader({
        hub: hubSaying(answer),
        known: async () => false,
        tipHeight: async () => 10,
      });
      const status = await read(TXID);
      expect(status.state).toBe(answer);
      expect(status.nextFlushHeight).toBeNull();
      expect(status.blocksToFlush).toBeNull();
    }
  });

  it("never asks about a transaction we hold, and says it is found here", async () => {
    const hub = hubSaying("queued");
    const read = hubQueueReader({ hub, known: async () => true, tipHeight: async () => 10 });
    expect((await read(TXID)).state).toBe("found");
    expect(hub.lookup).not.toHaveBeenCalled();
  });

  it("never asks when our own read failed", async () => {
    const hub = hubSaying("queued");
    const read = hubQueueReader({
      hub,
      known: () => Promise.reject(new Error("node busy")),
      tipHeight: async () => 10,
    });
    expect((await read(TXID)).state).toBe("unavailable");
    expect(hub.lookup).not.toHaveBeenCalled();
  });

  it("is off without a hub, before reading anything of ours", async () => {
    const known = vi.fn(async () => false);
    const tipHeight = vi.fn(async () => 1);
    const off = hubQueueReader({ hub: undefined, known, tipHeight });
    expect(await off(TXID)).toMatchObject({ state: "off", tipHeight: null });
    expect(known).not.toHaveBeenCalled();
    expect(tipHeight).not.toHaveBeenCalled();
  });

  it("keeps a queued answer without a tip", async () => {
    const noTip = hubQueueReader({
      hub: hubSaying("queued"),
      known: async () => false,
      tipHeight: () => Promise.reject(new Error("down")),
    });
    expect(await noTip(TXID)).toMatchObject({
      state: "queued",
      tipHeight: null,
      nextFlushHeight: null,
    });
  });
});

describe("GET /chain/hub-queue/:txid", () => {
  const status: HubQueueStatus = {
    txid: TXID,
    state: "queued",
    nextFlushHeight: 120,
    blocksToFlush: 20,
    tipHeight: 100,
    checkedAt: 1,
  };

  it("answers the reader's status, uncached", async () => {
    const app = hubQueueRoutes(async () => status);
    const res = await app.request(`/chain/hub-queue/${TXID}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(status);
  });

  it("refuses anything but a 64-hex txid without reading", async () => {
    const read = vi.fn(async () => status);
    const app = hubQueueRoutes(read);
    for (const bad of ["abc", "zz".repeat(32), `${TXID}00`]) {
      expect((await app.request(`/chain/hub-queue/${bad}`)).status).toBe(400);
    }
    expect(read).not.toHaveBeenCalled();
  });
});

describe("/v1/transactions/{txid} 404", () => {
  const appWith = (hubQueue?: HubQueueReader) =>
    v1Routes({
      chain: { getTransaction: async () => undefined } as unknown as V1ChainPort,
      store: new MemoryStorePort(),
      enabledProtocols: {},
      ...(hubQueue ? { hubQueue } : {}),
    });

  it("carries the hub's answer beside the error, cached briefly", async () => {
    const queued: HubQueueStatus = {
      txid: TXID,
      state: "queued",
      nextFlushHeight: 3_700_020,
      blocksToFlush: 5,
      tipHeight: 3_700_015,
      checkedAt: 1_800_000_000,
    };
    const res = await appWith(async () => queued).request(`/v1/transactions/${TXID}`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("public, max-age=10");
    const body = (await res.json()) as { error: { code: string }; hubQueue: unknown };
    expect(body.error.code).toBe("not_found");
    expect(body.hubQueue).toEqual(queued);
  });

  it("says the hub is off when this API asks none", async () => {
    const body = (await (await appWith().request(`/v1/transactions/${TXID}`)).json()) as {
      hubQueue: HubQueueStatus;
    };
    expect(body.hubQueue).toMatchObject({ txid: TXID, state: "off", nextFlushHeight: null });
  });

  it("asks nothing for an id that is not 64 hex, and says so with null", async () => {
    const read = vi.fn<HubQueueReader>();
    const res = await appWith(read).request(`/v1/transactions/not-a-txid`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { hubQueue: unknown }).hubQueue).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});
