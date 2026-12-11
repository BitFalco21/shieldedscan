import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HubQueueStatus } from "@/domain";
import type { ExplorerDataSource } from "@/data/source";
import { fixtureDataSource } from "@/data/fixture-source";
import { HUB_QUEUED_TXID } from "@/fixtures/ids";

/** The waiting page's poll: is the transaction here yet, and if not, what does the hub say? */

const hubFlag = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/zero-indexer-hub", () => ({
  get isHubLookupEnabled() {
    return hubFlag.on;
  },
}));

let hubAnswer: (() => Promise<HubQueueStatus>) | null = null;
const source = new Proxy(fixtureDataSource, {
  get(target, property, receiver) {
    if (property === "getHubQueue" && hubAnswer) return hubAnswer;
    return Reflect.get(target, property, receiver) as unknown;
  },
}) as ExplorerDataSource;
vi.mock("@/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/data")>()),
  getDataSource: () => source,
}));

const ask = async (txid: string) => {
  const { GET } = await import("../api/hub-queue/route");
  const res = await GET(new Request(`http://site.test/api/hub-queue?txid=${txid}`));
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
};

beforeEach(() => {
  hubFlag.on = true;
  hubAnswer = null;
});

describe("GET /api/hub-queue", () => {
  it("echoes the txid with the hub's state, never cached", async () => {
    expect(await ask(HUB_QUEUED_TXID)).toEqual({
      status: 200,
      cache: "private, no-store",
      body: { txid: HUB_QUEUED_TXID, state: "queued" },
    });
  });

  it("says found once the transaction is here, in one read of the API", async () => {
    const known = "a3f29c4e".padEnd(64, "0");
    const getTransaction = vi.spyOn(fixtureDataSource, "getTransaction");
    expect((await ask(known)).body).toEqual({ txid: known, state: "found" });
    // The hub route checks our index and node itself; the poll costs no second round trip.
    expect(getTransaction).not.toHaveBeenCalled();
    getTransaction.mockRestore();
  });

  it("turns an API without the hub route, or a transient failure, into unavailable", async () => {
    hubAnswer = () => Promise.reject(new Error("chain API returned 404 for hub queue"));
    expect((await ask(HUB_QUEUED_TXID)).body.state).toBe("unavailable");
    hubAnswer = () =>
      Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    expect((await ask(HUB_QUEUED_TXID)).body.state).toBe("unavailable");
  });

  it("refuses a malformed id, and answers nothing where no hub is asked", async () => {
    expect((await ask("nope")).status).toBe(400);
    hubFlag.on = false;
    expect((await ask(HUB_QUEUED_TXID)).status).toBe(404);
  });
});
