import { describe, expect, it } from "vitest";
import { getWalletServers } from "@/fixtures";
import {
  WALLET_CHECK_STALE_SECONDS,
  isWalletCheckStale,
  isWalletServerReport,
  type WalletServerReport,
} from "../wallet-servers";

const NOW = 1_800_000_000;
const report = getWalletServers(NOW);
const altered = (change: (r: WalletServerReport) => void): unknown => {
  const copy = structuredClone(report);
  change(copy);
  return copy;
};

describe("isWalletServerReport", () => {
  it("takes what the API sends, before the first run too", () => {
    expect(isWalletServerReport(JSON.parse(JSON.stringify(report)))).toBe(true);
    const empty = { run: null, servers: [], dayChecks: [], discardedSince: 0, asOf: NOW };
    expect(isWalletServerReport(empty)).toBe(true);
  });

  it.each<[string, (r: WalletServerReport) => void]>([
    ["an unknown state", (r) => (r.servers[0]!.state = "fine" as never)],
    [
      "a warning that does not say why",
      (r) => {
        const warned = r.servers.find((s) => s.state === "warning")!;
        warned.faultKinds = [];
      },
    ],
    ["a reason without a warning", (r) => (r.servers[0]!.faultKinds = ["tx-missing"])],
    ["a day that does not fit its checks", (r) => r.dayChecks.pop()],
    ["a missing count", (r) => Reflect.deleteProperty(r.servers[0]!.week, "answered")],
    ["a run without its hash", (r) => Reflect.deleteProperty(r.run!, "toHash")],
  ])("refuses %s", (_, change) => {
    expect(isWalletServerReport(altered(change))).toBe(false);
  });
});

describe("isWalletCheckStale", () => {
  it("turns old three hours after the run ended, not after it began", () => {
    const at = (asOf: number) => isWalletCheckStale({ ...report, asOf });
    const end = report.run!.finishedAt;
    expect(at(end + WALLET_CHECK_STALE_SECONDS)).toBe(false);
    expect(at(end + WALLET_CHECK_STALE_SECONDS + 1)).toBe(true);
    expect(isWalletCheckStale({ ...report, run: null })).toBe(false);
  });
});
