import { Hono } from "hono";
import {
  type HubQueueState,
  type HubQueueStatus,
  TXID_HEX,
  nextHubFlushHeight,
} from "@/domain/hub-queue";
import type { ZeroIndexerHub } from "./zero-indexer-hub";

/**
 * Whether a zero-indexer hub holds a transaction this explorer has no record of.
 *
 * The hub is asked only on the not-found path: when neither the index nor the node (its mempool
 * included) knows the txid. A transaction we hold is `found` without a hub request, and a read of
 * ours that fails is `unavailable` without one too, so a node outage cannot turn every lookup into
 * a request to the hub. With no hub configured the answer is `off` before anything is read. Shared by `/chain/hub-queue/:txid` (the `/tx` page) and the `/v1`
 * transaction 404, so both draw on one hub budget and one cache per process.
 */

export interface HubQueueDeps {
  /** Absent: this deployment asks no hub, and every answer is `off`. */
  hub: Pick<ZeroIndexerHub, "lookup"> | undefined;
  /** Whether the index or the node knows the txid. A rejection is an outage of ours. */
  known: (txid: string) => Promise<boolean>;
  /** Our node's tip, or null when it cannot be read. */
  tipHeight: () => Promise<number | null>;
  now?: () => number;
}

export type HubQueueReader = (txid: string) => Promise<HubQueueStatus>;

export function hubQueueReader(deps: HubQueueDeps): HubQueueReader {
  const now = deps.now ?? Date.now;
  return async (raw) => {
    if (!TXID_HEX.test(raw)) throw new TypeError("not a 64-hex txid");
    const txid = raw.toLowerCase();
    const answer = (state: HubQueueState, atMs: number, tip: number | null): HubQueueStatus => {
      const flush = state === "queued" && tip !== null ? nextHubFlushHeight(tip) : null;
      return {
        txid,
        state,
        nextFlushHeight: flush,
        blocksToFlush: flush === null || tip === null ? null : flush - tip,
        tipHeight: tip,
        checkedAt: Math.floor(atMs / 1000),
      };
    };
    if (!deps.hub) return answer("off", now(), null);
    const hub = deps.hub;
    const tipPromise = deps.tipHeight().catch(() => null);
    let known: boolean;
    try {
      known = await deps.known(txid);
    } catch {
      return answer("unavailable", now(), await tipPromise);
    }
    if (known) return answer("found", now(), await tipPromise);
    const [{ answer: state, at }, tip] = await Promise.all([hub.lookup(txid), tipPromise]);
    return answer(state, at, tip);
  };
}

/** `GET /chain/hub-queue/:txid` — private, behind the bearer gate like every `/chain` route. */
export function hubQueueRoutes(read: HubQueueReader): Hono {
  const app = new Hono();
  app.get("/chain/hub-queue/:txid", async (c) => {
    const txid = c.req.param("txid");
    if (!TXID_HEX.test(txid)) return c.json({ error: "txid must be 64 hex characters" }, 400);
    c.header("Cache-Control", "no-store");
    return c.json(await read(txid));
  });
  return app;
}
