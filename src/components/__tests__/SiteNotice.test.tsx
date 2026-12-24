import { act, fireEvent, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_URL, VOTE_CLOSES_MS } from "@/lib/site-notice";
import { SiteNotice } from "../SiteNotice";

const path = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

const at = (ms: number) =>
  vi.useFakeTimers({ now: ms, toFake: ["Date", "setTimeout", "clearTimeout"] });

beforeEach(() => {
  path.current = "/";
});
afterEach(() => vi.useRealTimers());

function expectNothingStored() {
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
  expect(document.cookie).toBe("");
}

describe("SiteNotice while the vote is open", () => {
  it("links this site's proposal in a new tab, without a referrer", () => {
    at(VOTE_CLOSES_MS - 60_000);
    render(<SiteNotice rendered="vote" />);
    expect(document.body.textContent).toContain("open until 29 Dec, 20:00 UTC");
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(PROPOSAL_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("closes at 29 Dec 2026, 20:00 UTC", () => {
    expect(new Date(VOTE_CLOSES_MS).toISOString()).toBe("2026-12-29T20:00:00.000Z");
  });

  it("switches an open tab to the donation line at the close, even if the vote was dismissed", () => {
    at(VOTE_CLOSES_MS - 60_000);
    render(<SiteNotice rendered="vote" />);
    fireEvent.click(screen.getByRole("button", { name: "Close the vote notice" }));
    expect(screen.queryByRole("link")).toBeNull();
    act(() => vi.advanceTimersByTime(61_000));
    expect(screen.getByRole("link").getAttribute("href")).toBe("/donate");
  });
});

describe("SiteNotice after the vote", () => {
  it("asks for donations in the same tab, with no end date", () => {
    for (const later of [0, 400 * 86_400_000]) {
      at(VOTE_CLOSES_MS + later);
      const view = render(<SiteNotice rendered="donate" />);
      expect(document.body.textContent).toContain("free, open source and bootstrapped");
      expect(document.body.textContent).not.toContain("voting");
      const link = screen.getByRole("link");
      expect(link.getAttribute("href")).toBe("/donate");
      expect(link.getAttribute("target")).toBeNull();
      view.unmount();
    }
  });

  it("corrects a cached page that still shows the vote, without a hydration error", async () => {
    vi.useFakeTimers({ now: VOTE_CLOSES_MS + 1, toFake: ["Date"] });
    const host = document.createElement("div");
    host.innerHTML = renderToString(<SiteNotice rendered="vote" />);
    expect(host.textContent).toContain("voting is open");
    const onRecoverableError = vi.fn();
    const root = await act(async () =>
      hydrateRoot(host, <SiteNotice rendered="vote" />, { onRecoverableError }),
    );
    expect(host.textContent).toContain("donate →");
    expect(host.textContent).not.toContain("voting");
    expect(onRecoverableError).not.toHaveBeenCalled();
    act(() => root.unmount());
  });

  it("keeps the donation line for a reader whose clock is behind", () => {
    at(VOTE_CLOSES_MS - 86_400_000);
    render(<SiteNotice rendered="donate" />);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/donate");
  });

  it("closes on the cross, stores nothing, and is back on the next visit", () => {
    at(VOTE_CLOSES_MS);
    const visit = render(<SiteNotice rendered="donate" />);
    fireEvent.click(screen.getByRole("button", { name: "Close the donation notice" }));
    expect(screen.queryByRole("link")).toBeNull();
    expectNothingStored();
    visit.unmount();
    render(<SiteNotice rendered="donate" />);
    expect(screen.getByRole("link").getAttribute("href")).toBe("/donate");
  });

  it("stays off the donate page and Zeno's console", () => {
    at(VOTE_CLOSES_MS);
    for (const hidden of ["/donate", "/ai-agent"]) {
      path.current = hidden;
      const view = render(<SiteNotice rendered="donate" />);
      expect(screen.queryByRole("link")).toBeNull();
      view.unmount();
    }
  });
});
