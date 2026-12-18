import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_URL, VOTE_CLOSES_MS, VoteBanner } from "../VoteBanner";

afterEach(() => vi.useRealTimers());

describe("VoteBanner", () => {
  it("says the vote is open and links this site's proposal in a new tab, without a referrer", () => {
    vi.useFakeTimers({ now: VOTE_CLOSES_MS - 60_000, toFake: ["Date"] });
    render(<VoteBanner />);
    expect(document.body.textContent).toContain("open until 29 Dec, 20:00 UTC");
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe(PROPOSAL_URL);
    expect(link.textContent).toContain("shieldedscan's proposal");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("closes when the reader presses the cross, storing nothing", () => {
    vi.useFakeTimers({ now: VOTE_CLOSES_MS - 60_000, toFake: ["Date"] });
    render(<VoteBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Close the vote notice" }));
    expect(screen.queryByRole("link")).toBeNull();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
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
