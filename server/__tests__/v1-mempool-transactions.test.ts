import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeCursor } from "@/data/cursor";
import type { MempoolKind } from "../mempool-kind";
import { createMempoolReader, MAX_DEPENDS_ON, MEMPOOL_SNAPSHOT_TTL_MS } from "../mempool-listing";
import { NodeRpcError, type RpcMempoolEntry } from "../node-rpc";
import {
  V1_MEMPOOL_TRANSACTIONS_PATH,
  v1MempoolTransactionsRoutes,
} from "../v1/mempool-transactions";
import type { V1MempoolTransactions } from "../v1/dto";
import { v1Routes } from "../v1/routes";
import { MemoryStorePort } from "../crosschain-store";
import { documentedExample, shapeOf } from "./support/documented-shape";

/**
 * `/v1/mempool/transactions` over a fake node: what a row states and what its nulls mean, one node
 * read however many callers, a failure that is never an empty list, and paging over a list that
 * moves.
 */

const T0 = 1_800_000_000;
const id = (n: number) => n.toString(16).padStart(64, "0");
const entry = (time: number | undefined, over: Partial<RpcMempoolEntry> = {}): RpcMempoolEntry => ({
  size: 2_000,
  fee: 0.0001,
  time,
  height: 100,
  depends: [],
  ...over,
});

type Listing = Record<string, RpcMempoolEntry>;

function harness(initial: Listing, kinds: Record<string, MempoolKind> = {}) {
  const state = {
    listing: initial as unknown,
    kinds: new Map(Object.entries(kinds)),
    nodeError: null as Error | null,
    kindsError: null as Error | null,
  };
  const logs: string[] = [];
  const node = vi.fn(async () => {
    if (state.nodeError) throw state.nodeError;
    return state.listing as Listing;
  });
  const loadKinds = vi.fn(async (_txids: readonly string[]) => {
    if (state.kindsError) throw state.kindsError;
    return state.kinds;
  });
  const reader = createMempoolReader({ listing: node, kinds: loadKinds, log: (m) => logs.push(m) });
  const app = v1Routes({
    store: new MemoryStorePort(),
    enabledProtocols: {},
    extensions: [
      {
        routes: v1MempoolTransactionsRoutes(reader),
        endpoints: [V1_MEMPOOL_TRANSACTIONS_PATH],
      },
    ],
  } as unknown as Parameters<typeof v1Routes>[0]);
  const get = async (query = "") => {
    const res = await app.request(`${V1_MEMPOOL_TRANSACTIONS_PATH}${query}`);
    return { res, status: res.status, body: (await res.json()) as V1MempoolTransactions };
  };
  const expire = () => vi.advanceTimersByTime(MEMPOOL_SNAPSHOT_TTL_MS + 1);
  return { state, node, loadKinds, logs, get, app, expire };
}

/** Every page to the end, `between` run after each. */
async function walk(
  h: ReturnType<typeof harness>,
  limit: number,
  between: (page: number) => void = () => {},
) {
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    const { status, body } = await h.get(
      `?limit=${limit}${cursor === null ? "" : `&cursor=${cursor}`}`,
    );
    expect(status).toBe(200);
    seen.push(...body.items.map((t) => t.txid));
    cursor = body.nextCursor;
    if (cursor === null) return seen;
    between(page);
  }
  throw new Error("paging never ended");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0 * 1000);
});
afterEach(() => vi.useRealTimers());

describe("/v1/mempool/transactions", () => {
  it("states each live entry, newest first, ties by txid, with the node's own figures", async () => {
    const h = harness(
      {
        [id(1)]: entry(T0 - 30, { size: 3_000, fee: 0.00015 }),
        [id(2)]: entry(T0 - 10),
        [id(10)]: entry(T0 - 10, { depends: [id(1)] }),
      },
      { [id(1)]: "transparent", [id(2)]: "shielded", [id(10)]: "mixed" },
    );
    const { status, body, res } = await h.get();
    expect(status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("max-age=5");
    expect(body).toEqual({
      basis: expect.stringMatching(/own node.*not the network's/),
      pendingCount: 3,
      items: [
        {
          txid: id(10),
          seenAt: T0 - 10,
          sizeBytes: 2_000,
          feeZat: 10_000,
          feeRateZatPerByte: 5,
          dependsOn: [id(1)],
          dependsOnCount: 1,
          kind: "mixed",
        },
        expect.objectContaining({ txid: id(2), kind: "shielded", dependsOn: [] }),
        expect.objectContaining({
          txid: id(1),
          sizeBytes: 3_000,
          feeZat: 15_000,
          kind: "transparent",
        }),
      ],
      nextCursor: null,
      asOf: T0,
    });
  });

  it("gives a null its reason: no fee, size, time, parents or kind is ever a 0 or a default", async () => {
    const h = harness({ [id(1)]: {}, [id(2)]: entry(0, { fee: 0 }) });
    const { body } = await h.get();
    expect(body.items).toEqual([
      expect.objectContaining({
        txid: id(2),
        seenAt: null,
        // A fee the node states as 0 is a fee of 0.
        feeZat: 0,
        feeRateZatPerByte: 0,
        kind: null,
        unknowns: { seenAt: "unmeasured", kind: "unmeasured" },
      }),
      {
        txid: id(1),
        seenAt: null,
        sizeBytes: null,
        feeZat: null,
        feeRateZatPerByte: null,
        dependsOn: null,
        dependsOnCount: null,
        kind: null,
        unknowns: {
          seenAt: "unmeasured",
          sizeBytes: "unmeasured",
          feeZat: "unmeasured",
          feeRateZatPerByte: "unmeasured",
          dependsOn: "unmeasured",
          dependsOnCount: "unmeasured",
          kind: "unmeasured",
        },
      },
    ]);
  });

  it("never rounds a small fee rate to 0", async () => {
    const h = harness({ [id(1)]: entry(T0, { size: 300_000, fee: 0.00000001 }) });
    expect((await h.get()).body.items[0]!.feeRateZatPerByte).toBe(0.00000333333);
  });

  it("caps a long dependency list beside its true count", async () => {
    const parents = Array.from({ length: 700 }, (_, i) => id(i + 100));
    const h = harness({ [id(1)]: entry(T0, { depends: parents }) });
    const row = (await h.get()).body.items[0]!;
    expect(row.dependsOn).toEqual(parents.slice(0, MAX_DEPENDS_ON));
    expect(row.dependsOnCount).toBe(700);
  });

  it("answers a truly empty mempool with an empty list and a count of 0", async () => {
    const h = harness({});
    const { status, body } = await h.get();
    expect(status).toBe(200);
    expect(body).toMatchObject({ pendingCount: 0, items: [], nextCursor: null, asOf: T0 });
    expect(h.loadKinds).not.toHaveBeenCalled();
  });

  it("has the shape /api-docs prints", async () => {
    const h = harness(
      { [id(1)]: entry(T0, { depends: [id(3)] }), [id(2)]: entry(T0 - 1), [id(3)]: entry(T0 - 2) },
      { [id(2)]: "mixed" },
    );
    const documented = documentedExample(V1_MEMPOOL_TRANSACTIONS_PATH) as V1MempoolTransactions;
    const { body } = await h.get("?limit=2");
    expect(shapeOf(body)).toEqual(shapeOf(documented));
    // The first row's kind is still unknown; the second's is not.
    expect(shapeOf(body.items[1]!)).toEqual(
      // An empty list has no item to take a shape from, in the answer or in the example.
      shapeOf(documented.items[1]!),
    );
    expect(documented.basis).toBe(body.basis);
  });
});

describe("the node read behind it", () => {
  it("is one call for fifty callers at once, and for every caller in the next five seconds", async () => {
    const h = harness({ [id(1)]: entry(T0), [id(2)]: entry(T0 - 1) });
    const answers = await Promise.all(
      Array.from({ length: 50 }, (_, i) => h.get(`?limit=${1 + (i % 2)}`)),
    );
    expect(answers.every((a) => a.status === 200)).toBe(true);
    vi.advanceTimersByTime(MEMPOOL_SNAPSHOT_TTL_MS - 1);
    await h.get();
    expect(h.node).toHaveBeenCalledTimes(1);
    expect(h.loadKinds).toHaveBeenCalledTimes(1);
    h.expire();
    await h.get();
    expect(h.node).toHaveBeenCalledTimes(2);
  });

  it("states when it was read, not when it was asked for", async () => {
    const h = harness({ [id(1)]: entry(T0) });
    await h.get();
    vi.advanceTimersByTime(3_000);
    expect((await h.get()).body.asOf).toBe(T0);
  });

  it.each([
    ["the node is down", new Error("ECONNREFUSED")],
    ["the read timed out", new NodeRpcError("getrawmempool", "aborted due to timeout")],
    ["the answer passed the size cap", new NodeRpcError("getrawmempool", "body exceeds the cap")],
  ])("is a 503 with Retry-After when %s, and the next caller asks again", async (_name, error) => {
    const h = harness({ [id(1)]: entry(T0) });
    h.state.nodeError = error;
    const failed = await h.get();
    expect(failed.status).toBe(503);
    expect(failed.res.headers.get("retry-after")).toBe("5");
    expect(failed.res.headers.get("cache-control")).toBeNull();
    expect(failed.body).toMatchObject({ error: { code: "upstream_unavailable" } });
    expect(failed.body).not.toHaveProperty("items");
    h.state.nodeError = null;
    expect((await h.get()).body.pendingCount).toBe(1);
  });

  it.each([
    ["null", null],
    ["a list of ids", [id(1)]],
    ["a key that is no txid", { nonsense: {} }],
    ["an entry that is no object", { [id(1)]: 5 }],
  ])("is a 503, never an empty list, when the node answers %s", async (_name, listing) => {
    const h = harness({});
    h.state.listing = listing;
    expect((await h.get()).status).toBe(503);
  });

  it("is a 503 where no node is configured", async () => {
    const res = await v1MempoolTransactionsRoutes(undefined).request(V1_MEMPOOL_TRANSACTIONS_PATH);
    expect(res.status).toBe(503);
  });

  it("nulls the kinds, never the list, when the kinds cannot be read", async () => {
    const h = harness({ [id(1)]: entry(T0) }, { [id(1)]: "mixed" });
    h.state.kindsError = new Error('column "kind" does not exist');
    const { status, body } = await h.get();
    expect(status).toBe(200);
    expect(body.items[0]).toMatchObject({
      feeZat: 10_000,
      kind: null,
      unknowns: { kind: "unmeasured" },
    });
    expect(h.logs).toHaveLength(1);
    // Said once a minute, not once per read.
    h.expire();
    await h.get();
    expect(h.logs).toHaveLength(1);
    h.state.kindsError = null;
    h.expire();
    expect((await h.get()).body.items[0]!.kind).toBe("mixed");
  });
});

describe("paging a list that moves", () => {
  /** Ties of three to a second, and three entries without a time. */
  const many = (): Listing => ({
    ...Object.fromEntries(
      Array.from({ length: 20 }, (_, i) => [id(i + 1), entry(T0 - Math.floor(i / 3))]),
    ),
    [id(900)]: entry(undefined),
    [id(901)]: entry(0),
    [id(902)]: entry(undefined),
  });
  const bytewiseNewestFirst = (listing: Listing) =>
    Object.keys(listing).sort((a, b) => {
      const byTime = (listing[b]!.time || -1) - (listing[a]!.time || -1);
      return byTime !== 0 ? byTime : a < b ? 1 : -1;
    });

  it.each([1, 2, 3, 7, 100])("walks every entry once, %i at a time", async (limit) => {
    const h = harness(many());
    expect(await walk(h, limit)).toEqual(bytewiseNewestFirst(many()));
  });

  it("puts entries without a time last, by txid", async () => {
    const h = harness(many());
    const { body } = await h.get("?limit=100");
    expect(body.items.slice(-3).map((t) => [t.txid, t.seenAt])).toEqual([
      [id(902), null],
      [id(901), null],
      [id(900), null],
    ]);
  });

  it("neither repeats nor skips an entry that stayed, while others arrive and leave", async () => {
    const start = many();
    const h = harness(start);
    const gone = new Set<string>();
    const seen = await walk(h, 4, (page) => {
      const listing = { ...(h.state.listing as Listing) };
      // Two arrive on top, one leaves from below, and the row the cursor names leaves too.
      listing[id(5_000 + page)] = entry(T0 + 10 + page);
      listing[id(6_000 + page)] = entry(T0 + 10 + page);
      for (const txid of [id(20 - page), id(4)]) {
        if (txid in listing) gone.add(txid);
        delete listing[txid];
      }
      h.state.listing = listing;
      h.expire();
    });
    expect(new Set(seen).size).toBe(seen.length);
    const stayed = bytewiseNewestFirst(start).filter((txid) => !gone.has(txid));
    expect(seen.filter((txid) => stayed.includes(txid))).toEqual(stayed);
    // What arrived meanwhile is on a fresh first page, never inside a later one.
    expect(seen.filter((txid) => !(txid in start))).toEqual([]);
  });

  it("keeps its place in a cursor older than the list", async () => {
    const h = harness({ [id(1)]: entry(T0 - 100) });
    const cursor = encodeCursor(T0, id(5));
    expect((await h.get(`?cursor=${cursor}`)).body.items.map((t) => t.txid)).toEqual([id(1)]);
    const past = encodeCursor(-1, id(0));
    expect((await h.get(`?cursor=${past}`)).body).toMatchObject({ items: [], nextCursor: null });
  });
});

describe("its parameters", () => {
  it.each([
    ["not base64 of a pair", "?cursor=zzz"],
    ["empty", "?cursor="],
    ["a time out of range", `?cursor=${encodeCursor("99999999999999999999", id(1))}`],
    ["a time below the last place", `?cursor=${encodeCursor(-2, id(1))}`],
    ["a time of 0", `?cursor=${encodeCursor(0, id(1))}`],
    ["a fractional time", `?cursor=${encodeCursor(1.5, id(1))}`],
    ["another spelling of a number", `?cursor=${encodeCursor("1e3", id(1))}`],
    ["no txid", `?cursor=${encodeCursor(T0, "5")}`],
    ["an upper-case txid", `?cursor=${encodeCursor(T0, "A".repeat(64))}`],
  ])("refuses a cursor that is %s", async (_name, query) => {
    const h = harness({ [id(1)]: entry(T0) });
    const { status, body } = await h.get(query);
    expect(status).toBe(400);
    expect(body).toMatchObject({ error: { code: "invalid_parameter" } });
    expect(h.node).not.toHaveBeenCalled();
  });

  it.each(["0", "101", "-1", "1.5", "abc"])("refuses limit=%s", async (limit) => {
    expect((await harness({}).get(`?limit=${limit}`)).status).toBe(400);
  });

  it("refuses a parameter it does not have, before reading the node", async () => {
    const h = harness({});
    const { status, body } = await h.get("?kind=mixed");
    expect(status).toBe(400);
    expect(body).toMatchObject({ error: { code: "unknown_parameter" } });
    expect(h.node).not.toHaveBeenCalled();
  });

  it("answers 25 by default and at most 100", async () => {
    const listing = Object.fromEntries(
      Array.from({ length: 150 }, (_, i) => [id(i + 1), entry(T0)]),
    );
    const h = harness(listing);
    const first = (await h.get()).body;
    expect(first.items).toHaveLength(25);
    expect(first.pendingCount).toBe(150);
    expect((await h.get("?limit=100")).body.items).toHaveLength(100);
  });
});
