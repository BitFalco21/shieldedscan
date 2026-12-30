import { Hono } from "hono";
import { decodeCursorForColumn, encodeCursor, INT8_SORT_KEY_MAX } from "@/data/cursor";
import {
  comparePlaces,
  type MempoolReader,
  type MempoolSnapshot,
  type PendingPlace,
  type PendingTx,
  placeOf,
} from "../mempool-listing";
import type { V1MempoolTransactions, V1PendingTransaction, V1Unknowns } from "./dto";
import { routeGroupErrors, setCache } from "./http";
import { withUnknowns } from "./map";
import { ParamError, rejectUnknown } from "./params";

/**
 * `/v1/mempool/transactions`: what our node holds unmined, newest first.
 *
 * The cursor is a place (seenAt, txid), not an offset into a list that changes every few seconds.
 * A transaction keeps its place while it stays, so paging on neither repeats nor skips it; newer
 * arrivals sort above every cursor and are on a fresh first page. A reorg is the exception: the node
 * empties its pool and takes each one in again with a new time, so places move and `BASIS` says so.
 */

export const V1_MEMPOOL_TRANSACTIONS_PATH = "/v1/mempool/transactions";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const RETRY_AFTER_SECONDS = 5;

const BASIS =
  "Our own node's mempool, not the network's: other nodes hold other transactions. seenAt is when our node accepted a transaction, not when it was sent; after a reorg it takes its pending ones in again, with new times.";

const TXID = /^[0-9a-f]{64}$/;

function parseLimit(raw: string | undefined): number {
  if (raw === undefined || raw === "") return DEFAULT_LIMIT;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > MAX_LIMIT) {
    throw new ParamError("invalid_parameter", `limit must be an integer from 1 to ${MAX_LIMIT}`);
  }
  return n;
}

/** A place this endpoint could have issued, or a 400: a bad cursor never reads as page one. */
function parseCursor(raw: string | undefined): PendingPlace | null {
  if (raw === undefined) return null;
  const place = decodeCursorForColumn(raw, INT8_SORT_KEY_MAX);
  if (
    place === null ||
    place.sortKey === 0 ||
    !TXID.test(place.id) ||
    encodeCursor(place.sortKey, place.id) !== raw
  ) {
    throw new ParamError("invalid_parameter", "cursor is not one this endpoint issued");
  }
  return place;
}

function toPending(tx: PendingTx): V1PendingTransaction {
  const unknowns: V1Unknowns = {};
  for (const [field, value] of Object.entries(tx)) {
    if (value === null) unknowns[field] = "unmeasured";
  }
  return withUnknowns({ ...tx }, unknowns);
}

function toPage(
  { entries, asOf }: MempoolSnapshot,
  limit: number,
  cursor: PendingPlace | null,
): V1MempoolTransactions {
  const rest =
    cursor === null ? entries : entries.filter((tx) => comparePlaces(cursor, placeOf(tx)) < 0);
  const page = rest.slice(0, limit);
  const last = page.at(-1);
  const next = last !== undefined && rest.length > page.length ? placeOf(last) : null;
  return {
    basis: BASIS,
    pendingCount: entries.length,
    items: page.map(toPending),
    nextCursor: next && encodeCursor(next.sortKey, next.id),
    asOf,
  };
}

/** Without a reader (no node configured) every answer is the 503 a silent node gets. */
export function v1MempoolTransactionsRoutes(reader: MempoolReader | undefined): Hono {
  const app = new Hono();
  app.onError(
    routeGroupErrors(
      "our node could not list its mempool just now; retry shortly",
      RETRY_AFTER_SECONDS,
    ),
  );
  app.get(V1_MEMPOOL_TRANSACTIONS_PATH, async (c) => {
    const q = c.req.query();
    rejectUnknown(q, ["limit", "cursor"]);
    const limit = parseLimit(q.limit);
    const cursor = parseCursor(q.cursor);
    if (!reader) throw new Error("no node is configured");
    const page = toPage(await reader.snapshot(), limit, cursor);
    setCache(c, "mempool");
    return c.json(page);
  });
  return app;
}
