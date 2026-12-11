import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubQueueState } from "@/domain";
import { UNKNOWN_BEFORE_GIVING_UP } from "@/lib/hub-poll";
import { HUB_REFRESH_MAX, HUB_REFRESH_MS, HubQueueRefresh } from "../HubQueueRefresh";

/** Every re-render the component asks for, by the URL it goes to. */
const refresh = vi.fn();
const replace = vi.fn((url: string) => refresh(url));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }));

const TXID = "ab".repeat(32);
let hidden = false;
let answers: (HubQueueState | "fail")[] = [];
const polled: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  replace.mockClear();
  hidden = false;
  answers = [];
  polled.length = 0;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      polled.push(url);
      const next = answers.shift() ?? "queued";
      if (next === "fail") throw new TypeError("fetch failed");
      return new Response(JSON.stringify({ txid: TXID, state: next }), { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Advance one poll interval and let its answer settle. */
async function tick(n = 1) {
  for (let i = 0; i < n; i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HUB_REFRESH_MS);
    });
  }
}

describe("HubQueueRefresh", () => {
  it("asks this origin every 15 seconds and keeps the panel while still queued", async () => {
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    expect(screen.getByText("This page checks again every 15 seconds.")).toBeTruthy();
    await tick(3);
    expect(polled).toEqual(Array(3).fill(`/api/hub-queue?txid=${TXID}`));
    expect(refresh).not.toHaveBeenCalled();
  });

  it("keeps waiting through an unavailable hub or a failed poll, never dropping to the 404", async () => {
    answers = ["unavailable", "fail", "unavailable", "fail", "unavailable", "fail"];
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    await tick(6);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("goes to the plain page once the transaction is here", async () => {
    answers = ["found"];
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    await tick();
    expect(replace).toHaveBeenCalledWith(`/tx/${TXID}`, { scroll: false });
  });

  it("marks its own re-render, so a failed read there keeps it waiting", async () => {
    answers = ["published"];
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    await tick();
    expect(replace).toHaveBeenCalledWith(`/tx/${TXID}?waiting=1`, { scroll: false });
  });

  it("re-renders on published only when that changes what the page shows", async () => {
    answers = ["published", "published"];
    render(<HubQueueRefresh txid={TXID} shown="published" />);
    await tick(2);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("gives up only after several unknowns in a row, which a transient answer does not break", async () => {
    answers = ["unknown", "unavailable", "unknown"];
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    await tick(3);
    expect(refresh).not.toHaveBeenCalled();
    answers = Array(UNKNOWN_BEFORE_GIVING_UP).fill("unknown");
    await tick(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks nothing while the tab is hidden", async () => {
    hidden = true;
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    await tick(4);
    expect(polled).toEqual([]);
  });

  it("stops after an hour and tells the reader to reload", async () => {
    render(<HubQueueRefresh txid={TXID} shown="queued" />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HUB_REFRESH_MS * (HUB_REFRESH_MAX + 10));
    });
    expect(polled).toHaveLength(HUB_REFRESH_MAX);
    expect(screen.getByText("Stopped checking. Reload to check again.")).toBeTruthy();
  });
});
