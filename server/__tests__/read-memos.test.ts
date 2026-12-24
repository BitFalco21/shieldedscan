import { Pool } from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryStorePort } from "../crosschain-store";
import { networkRoutes } from "../network-routes";
import { v1Routes } from "../v1/routes";

/**
 * Reads that pass over a whole table are asked at most once a minute, however many callers ask.
 */

/** The list's height, its post-quantum holders and the summary. */
const RICH_LIST_QUERIES = 3;

/** Answers the rich-list summary's queries, whichever of them asks. */
const query = () =>
  vi.fn(async (sql: string) => {
    if (sql.includes("pq_lock")) return { rows: [] };
    const bands = [{ band: 0, addresses: 2, total_zat: 5 }];
    return {
      rows: [{ computed_height: 9, height: 9, unattributed_zat: 0, bands, top: ["3", "2"] }],
    };
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the rich-list distribution", () => {
  it("is read once for many callers of the public endpoint", async () => {
    const q = query();
    const app = v1Routes({
      store: new MemoryStorePort(),
      enabledProtocols: {},
      pool: { query: q } as unknown as Pool,
    });
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => app.request("/v1/rich-list/distribution")),
    );
    expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect((await app.request("/v1/rich-list/distribution")).status).toBe(200);
    expect(q).toHaveBeenCalledTimes(RICH_LIST_QUERIES);
  });

  it("is read once for many callers of the site's own route", async () => {
    const q = query();
    vi.spyOn(Pool.prototype, "query").mockImplementation(q as never);
    const app = networkRoutes({} as Parameters<typeof networkRoutes>[0], "postgres://unused/db");
    for (let i = 0; i < 3; i += 1) {
      expect((await app.request("/chain/rich-list/summary")).status).toBe(200);
    }
    expect(q).toHaveBeenCalledTimes(RICH_LIST_QUERIES);
  });

  it("does not hold a failure: the next caller asks again, and no outage is cached downstream", async () => {
    const q = query();
    q.mockRejectedValueOnce(new Error("canceling statement due to statement timeout"));
    const app = v1Routes({
      store: new MemoryStorePort(),
      enabledProtocols: {},
      pool: { query: q } as unknown as Pool,
    });
    const failed = await app.request("/v1/rich-list/distribution");
    expect(failed.status).toBe(503);
    expect(failed.headers.get("Cache-Control")).toBeNull();
    expect((await app.request("/v1/rich-list/distribution")).status).toBe(200);
  });
});

describe("/v1/crosschain/transfers/top", () => {
  it("ranks once per distinct question, and never answers one question with another's rows", async () => {
    const store = new MemoryStorePort();
    const top = vi.spyOn(store, "top");
    const app = v1Routes({ store, enabledProtocols: {} });
    const questions = [
      "by=zec",
      "by=usd",
      "by=zec&order=smallest",
      "by=zec&limit=5",
      "by=zec&chain=BTC",
      "by=zec&chain=ETH",
      "by=zec&direction=in",
      "by=zec&protocol=maya",
      "by=zec&min=100",
      "by=zec&minZec=100",
      "by=zec&from=2026-01-01",
      "by=zec&to=2026-01-01",
    ];
    for (let round = 0; round < 3; round += 1) {
      for (const q of questions) {
        expect((await app.request(`/v1/crosschain/transfers/top?${q}`)).status, q).toBe(200);
      }
    }
    expect(top).toHaveBeenCalledTimes(questions.length);
    expect(new Set(top.mock.calls.map((c) => JSON.stringify(c))).size).toBe(questions.length);
  });
});
