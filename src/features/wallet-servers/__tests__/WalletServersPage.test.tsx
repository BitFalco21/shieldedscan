import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WALLET_FAULT_KINDS, type WalletServerReport } from "@/domain";
import { getWalletServers } from "@/fixtures";
import { WalletServersPage } from "../WalletServersPage";
import { faultLines, othersText, weekText } from "../wallet-server-text";

const now = () => Math.floor(Date.now() / 1000);
const row = (host: string) => {
  const found = document.querySelector<HTMLElement>(`[data-server="${host}"]`);
  if (found === null) throw new Error(`no row for ${host}`);
  return found;
};

describe("WalletServersPage", () => {
  it("counts the complete servers and accounts for every other one", () => {
    const report = getWalletServers(now());
    render(<WalletServersPage report={report} />);
    const hero = screen.getByRole("region", { name: "The newest check" });
    expect(hero.textContent).toContain("3 of 9 servers sent us every shielded transaction");
    const others = [...othersText(report).matchAll(/(\d+) /g)].map((m) => Number(m[1]));
    expect(3 + others.reduce((a, b) => a + b, 0)).toBe(report.servers.length);
  });

  it("names a confirmed fault with its block, and nothing of one that is not", () => {
    render(<WalletServersPage report={getWalletServers(now())} />);
    const link = within(row("short.example")).getByRole("link", { name: "2,481,028" });
    expect(link.getAttribute("href")).toBe("/block/2481028");
    expect(row("short.example").textContent).toContain("It left out a shielded transaction");
    expect(row("checking.example").textContent).toContain("Something did not match.");
    expect(within(row("checking.example")).queryByRole("link")).toBeNull();
  });

  it("does not blame a server that did not answer, or show a zero for it", () => {
    render(<WalletServersPage report={getWalletServers(now())} />);
    const silent = row("silent.example");
    expect(silent.textContent).toContain("This says nothing about its data.");
    expect(silent.textContent).toContain("Behind —");
    expect(silent.textContent).toContain("7 days: answered 0 of 168 checks");
    expect(silent.textContent).not.toContain("complete in");
  });

  it("says the bars in words", () => {
    render(<WalletServersPage report={getWalletServers(now())} />);
    expect(
      within(row("short.example")).getByRole("img", {
        name: "Last 24 hours: 22 complete, 1 warning",
      }),
    ).toBeTruthy();
  });

  it("reads each bar out, a server's missing checks included", () => {
    render(<WalletServersPage report={getWalletServers(now())} />);
    const read = (host: string, key: string) => {
      const bars = within(row(host)).getByRole("group", { name: new RegExp(host) });
      fireEvent.keyDown(bars, { key });
      return within(bars).getByRole("status").textContent;
    };
    expect(read("short.example", "End")).toMatch(/^\d+ \w+, \d\d:\d\d UTCResultwarning$/);
    expect(read("short.example", "ArrowLeft")).toMatch(/Resultcomplete$/);
    expect(read("new.example", "Home")).toMatch(/Resultnone$/);
    // Five hours back is the hour whose check was lost: about when, and no result.
    read("complete.example", "End");
    for (let i = 0; i < 4; i++) read("complete.example", "ArrowLeft");
    expect(read("complete.example", "ArrowLeft")).toMatch(/, about \d\d:\d\d UTCResultnone$/);
    expect(read("complete.example", "ArrowLeft")).toMatch(/, \d\d:\d\d UTCResultcomplete$/);
  });

  it("calls results old by the reader's clock, though the copy was fresh when made", () => {
    const made = getWalletServers(now() - 4 * 3_600);
    render(<WalletServersPage report={made} />);
    expect(document.querySelector("[data-check-age=old]")).not.toBeNull();
    expect(screen.getByText(/old results, 4h ago/)).toBeTruthy();
  });

  it("says when newer checks were thrown out", () => {
    render(<WalletServersPage report={{ ...getWalletServers(now()), discardedSince: 2 }} />);
    expect(screen.getByText(/2 newer checks were thrown out/)).toBeTruthy();
  });

  it("keeps an outage, no run yet and a result apart", () => {
    const { rerender } = render(<WalletServersPage report={null} />);
    expect(document.querySelector("[data-server]")).toBeNull();
    expect(screen.queryByText("No check has finished yet.")).toBeNull();
    const none: WalletServerReport = {
      run: null,
      servers: [],
      dayChecks: [],
      discardedSince: 0,
      asOf: now(),
    };
    rerender(<WalletServersPage report={none} />);
    expect(screen.getByText("No check has finished yet.")).toBeTruthy();
  });
});

describe("the words", () => {
  it("has one for every kind of fault, and says a thing once", () => {
    const server = getWalletServers(now()).servers[0]!;
    for (const kind of WALLET_FAULT_KINDS)
      expect(faultLines({ ...server, faultKinds: [kind] })[0]!.text, kind).toMatch(/^It /);
    expect(faultLines({ ...server, faultKinds: ["hash", "prev-hash", "header"] })).toHaveLength(1);
  });

  it("keeps silence apart from faults", () => {
    expect(weekText({ checks: 9, answered: 9, complete: 8, warnings: 1 })).toBe(
      "7 days: complete in 8 of 9 checks",
    );
    expect(weekText({ checks: 9, answered: 7, complete: 7, warnings: 0 })).toBe(
      "7 days: answered 7 of 9 checks, complete in 7 of those",
    );
  });
});
