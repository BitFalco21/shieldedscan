import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VOTE_CLOSES_MS, VOTE_URL, VoteBanner } from "../VoteBanner";

afterEach(() => vi.useRealTimers());

describe("VoteBanner", () => {
  it("says the vote is open and links the proposals in a new tab, without a referrer", () => {
    vi.useFakeTimers({ now: VOTE_CLOSES_MS - 60_000, toFake: ["Date"] });
    render(<VoteBanner />);
    expect(document.body.textContent).toContain("open until 29 Dec, 20:00 UTC");
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(VOTE_URL);
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("is gone once the vote has closed", () => {
    vi.useFakeTimers({ now: VOTE_CLOSES_MS, toFake: ["Date"] });
    render(<VoteBanner />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("closes at 29 Dec 2026, 20:00 UTC", () => {
    expect(new Date(VOTE_CLOSES_MS).toISOString()).toBe("2026-12-29T20:00:00.000Z");
  });
});
