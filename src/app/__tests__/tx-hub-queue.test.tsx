import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubQueueStatus } from "@/domain";
import type { ExplorerDataSource } from "@/data/source";
import { fixtureDataSource } from "@/data/fixture-source";
import { HUB_QUEUED_TXID, TIP_HEIGHT } from "@/fixtures/ids";

/**
 * `/tx/<txid>` for a transaction this explorer has no record of: a zero-indexer hub's queued (or
 * just-published) transaction renders a page that refreshes itself; anything else stays a 404.
 */

let hubAnswer: ((txid: string) => Promise<HubQueueStatus>) | null = null;
const hubCalls: string[] = [];

const source = new Proxy(fixtureDataSource, {
  get(target, property, receiver) {
    if (property === "getHubQueue") {
      return (txid: string) => {
        hubCalls.push(txid);
        return hubAnswer ? hubAnswer(txid) : target.getHubQueue(txid);
      };
    }
    return Reflect.get(target, property, receiver) as unknown;
  },
}) as ExplorerDataSource;

vi.mock("@/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/data")>()),
  getDataSource: () => source,
  getCachedDataSource: () => source,
}));

const hubFlag = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/zero-indexer-hub", () => ({
  get isHubLookupEnabled() {
    return hubFlag.on;
  },
}));

const refresh = vi.fn();
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh }),
}));

const UNKNOWN_TXID = "ab".repeat(32);
const KNOWN_TXID = "a3f29c4e".padEnd(64, "0");

const loadPage = async (txid: string, query: Record<string, string> = {}) => {
  const { default: Page } = await import("../tx/[txid]/page");
  return Page({ params: Promise.resolve({ txid }), searchParams: Promise.resolve(query) });
};
const loadMetadata = async (txid: string) => {
  const { generateMetadata } = await import("../tx/[txid]/page");
  return generateMetadata({ params: Promise.resolve({ txid }) });
};

/** The digest Next gives `notFound()`, which is what answers HTTP 404. */
const NOT_FOUND = /NEXT_HTTP_ERROR_FALLBACK;404/;
const digestOf = async (p: Promise<unknown>) =>
  p.then(
    () => "rendered",
    (e: unknown) => String((e as { digest?: unknown }).digest ?? e),
  );

beforeEach(() => {
  hubFlag.on = true;
  hubAnswer = null;
  hubCalls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a transaction a hub holds", () => {
  it("renders the queued panel with the next batch, not a 404", async () => {
    render(await loadPage(HUB_QUEUED_TXID));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(HUB_QUEUED_TXID);
    expect(screen.getByText("Queued for batched publication")).toBeTruthy();
    const batch = Math.ceil((TIP_HEIGHT + 1) / 60) * 60;
    expect(document.body.textContent).toContain(`block ~${batch.toLocaleString("en-US")}`);
    expect(document.body.textContent).toContain(`~${(batch - TIP_HEIGHT).toLocaleString("en-US")}`);
    // No block, time or fee is stated for a transaction no block holds.
    expect(document.body.textContent).not.toMatch(/confirmations|FEE/);
  });

  it("is never indexed", async () => {
    expect((await loadMetadata(HUB_QUEUED_TXID)).robots).toEqual({ index: false });
    expect((await loadMetadata(KNOWN_TXID)).robots).toBeUndefined();
  });

  it("says it refreshes only once it can, so a reader without JavaScript is told to reload", async () => {
    const html = renderToStaticMarkup(await loadPage(HUB_QUEUED_TXID));
    expect(html).toContain("Reload to check again.");
    expect(html).not.toContain("every 15 seconds");
  });

  it("renders the published panel while the transaction is on its way here", async () => {
    hubAnswer = async (txid) => ({
      txid,
      state: "published",
      nextFlushHeight: null,
      blocksToFlush: null,
      tipHeight: TIP_HEIGHT,
      checkedAt: 1,
    });
    render(await loadPage(UNKNOWN_TXID));
    expect(screen.getByText("Published, on its way here")).toBeTruthy();
    expect(screen.queryByText("NEXT BATCH")).toBeNull();
  });
});

describe("the waiting page re-rendering itself", () => {
  const timeout = () =>
    Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" }));

  it("keeps waiting when the hub read fails, instead of a 404", async () => {
    for (const fail of [timeout, () => Promise.reject(new Error("chain API returned 404 for x"))]) {
      hubAnswer = fail;
      render(await loadPage(HUB_QUEUED_TXID, { waiting: "1" }));
      expect(screen.getByText("Waiting for batched publication")).toBeTruthy();
      expect(document.body.textContent).toContain("This page checks again every 15 seconds.");
      document.body.innerHTML = "";
    }
  });

  it("still 404s on a definite unknown", async () => {
    expect(await digestOf(loadPage(UNKNOWN_TXID, { waiting: "1" }))).toMatch(NOT_FOUND);
  });
});

describe("with no hub asked", () => {
  it("makes no extra read and answers the plain 404", async () => {
    hubFlag.on = false;
    expect(await digestOf(loadPage(HUB_QUEUED_TXID))).toMatch(NOT_FOUND);
    expect((await loadMetadata(HUB_QUEUED_TXID)).robots).toBeUndefined();
    expect(hubCalls).toEqual([]);
  });
});

describe("a transaction that arrives between the two reads", () => {
  it("is read again and rendered, never shown as waiting", async () => {
    let reads = 0;
    const getTransaction = fixtureDataSource.getTransaction.bind(fixtureDataSource);
    const spy = vi.spyOn(fixtureDataSource, "getTransaction").mockImplementation(async (id) => {
      reads += 1;
      // Absent for the page's reads before the hub answers (one per request in production).
      return reads <= 2 ? undefined : getTransaction(id);
    });
    hubAnswer = async (txid) => ({
      txid,
      state: "found",
      nextFlushHeight: null,
      blocksToFlush: null,
      tipHeight: TIP_HEIGHT,
      checkedAt: 1,
    });
    render(await loadPage(KNOWN_TXID));
    expect(screen.queryByText(/Published, on its way here|Queued for batched/)).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(KNOWN_TXID.slice(0, 8));
    spy.mockRestore();
  });
});

describe("everything else stays a 404", () => {
  it("a txid the hub does not hold", async () => {
    expect(await digestOf(loadPage(UNKNOWN_TXID))).toMatch(NOT_FOUND);
  });

  it("a hub that could not be asked, or a deployment that asks none", async () => {
    for (const state of ["unavailable", "off"] as const) {
      hubAnswer = async (txid) => ({
        txid,
        state,
        nextFlushHeight: null,
        blocksToFlush: null,
        tipHeight: null,
        checkedAt: 1,
      });
      expect(await digestOf(loadPage(UNKNOWN_TXID))).toMatch(NOT_FOUND);
    }
  });

  it("a hub read that timed out", async () => {
    hubAnswer = () =>
      Promise.reject(Object.assign(new Error("timed out"), { name: "TimeoutError" }));
    expect(await digestOf(loadPage(UNKNOWN_TXID))).toMatch(NOT_FOUND);
  });

  it("an API that does not mount the hub route yet (deploy skew)", async () => {
    hubAnswer = () => Promise.reject(new Error("chain API returned 404 for hub queue"));
    expect(await digestOf(loadPage(HUB_QUEUED_TXID))).toMatch(NOT_FOUND);
  });

  it("but a malformed answer from a mounted route still throws", async () => {
    hubAnswer = () =>
      Promise.reject(new Error("chain API returned an unrecognised hub queue shape"));
    expect(await digestOf(loadPage(HUB_QUEUED_TXID))).toMatch(/unrecognised hub queue shape/);
  });

  it("an id that is not a txid, without asking", async () => {
    expect(await digestOf(loadPage("not-a-txid"))).toMatch(NOT_FOUND);
    expect(hubCalls).toEqual([]);
  });

  it("never asks about a transaction this explorer has", async () => {
    render(await loadPage(KNOWN_TXID));
    expect(hubCalls).toEqual([]);
  });
});
