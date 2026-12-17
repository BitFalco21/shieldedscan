import { describe, expect, it } from "vitest";
import {
  CURRENT_UPGRADE,
  CURRENT_UPGRADE_RELEASES,
  NU7,
  NU7_RELEASES,
  NU8,
  NU8_RELEASES,
  classifyUpgradeReadiness,
  readinessHistory,
  releaseCarriesUpgrade,
  summarizeUpgradeReadiness,
  versionAtLeast,
  type NetReleaseGroup,
  type UpgradeRelease,
} from "@/domain";

const group = (over: Partial<NetReleaseGroup>): NetReleaseGroup => ({
  client: "Zebra",
  version: "6.4.2",
  protocolVersion: 170_160,
  nodes: 1,
  behindTip: 0,
  tipUnknown: 0,
  ...over,
});

const MAINNET_ZEBRA: UpgradeRelease = {
  client: "Zebra",
  firstVersion: "7.0.0",
  network: "mainnet",
  source: "https://example.invalid/notes",
  verifiedOn: "2026-10-21",
};

describe("NU7 constants", () => {
  it("carry ZIP 259's values, the mainnet height included", () => {
    expect(NU7.minProtocolVersion).toEqual({ mainnet: 170_190, testnet: 170_180 });
    // zcash/zips#1405; a multiple of 3, as ZIP 214 Revision 3 requires.
    expect(NU7.activationHeight).toEqual({ mainnet: 3_543_405, testnet: 4_465_026 });
    expect(NU7.activationHeight.mainnet! % 3).toBe(0);
    expect(NU7.branchId).toBe("0x77190AD9");
  });

  it("list only releases whose own notes schedule NU7 on mainnet", () => {
    expect(NU7_RELEASES.filter((r) => r.network === "mainnet").map((r) => r.client)).toEqual([
      "Zebra",
      "Zakura",
    ]);
  });

  it("count Zebra 7.0.0 on mainnet, never the testnet-only pre-release before it", () => {
    expect(releaseCarriesUpgrade("Zebra", "7.0.0", "mainnet", NU7_RELEASES)).toBe(true);
    expect(releaseCarriesUpgrade("Zebra", "7.2.0", "mainnet", NU7_RELEASES)).toBe(true);
    expect(releaseCarriesUpgrade("Zebra", "7.0.0-rc.0", "mainnet", NU7_RELEASES)).toBe(false);
    expect(releaseCarriesUpgrade("Zebra", "7.0.0-rc.0", "testnet", NU7_RELEASES)).toBe(true);
  });
});

describe("NU8 constants", () => {
  /** Zakura v1.10.0's notes, read 2026-12-14: height 3,685,000 and ZIP 204's 170,210. */
  it("carry the mainnet height and minimum Zakura v1.10.0 states", () => {
    expect(NU8.activationHeight).toEqual({ mainnet: 3_685_000, testnet: 4_726_000 });
    expect(NU8.minProtocolVersion).toEqual({ mainnet: 170_210, testnet: 170_200 });
    expect(NU8.zip).toBe(204);
  });

  it("count Zakura 1.10.0 and Zebra 8.0.0 and later on mainnet, and no earlier release", () => {
    expect(releaseCarriesUpgrade("Zakura", "1.10.0", "mainnet", NU8_RELEASES)).toBe(true);
    expect(releaseCarriesUpgrade("Zakura", "1.10.2", "mainnet", NU8_RELEASES)).toBe(true);
    expect(releaseCarriesUpgrade("Zakura", "1.9.3", "mainnet", NU8_RELEASES)).toBe(false);
    expect(releaseCarriesUpgrade("Zebra", "8.0.0", "mainnet", NU8_RELEASES)).toBe(true);
    expect(releaseCarriesUpgrade("Zebra", "8.0.1", "mainnet", NU8_RELEASES)).toBe(true);
    // Both candidates stopped at block 3,680,355, before the activation height.
    expect(releaseCarriesUpgrade("Zebra", "8.0.0-rc.1", "mainnet", NU8_RELEASES)).toBe(false);
    expect(releaseCarriesUpgrade("Zebra", "7.3.0", "mainnet", NU8_RELEASES)).toBe(false);
  });
});

describe("CURRENT_UPGRADE", () => {
  it("is NU8, with its own release table", () => {
    expect(CURRENT_UPGRADE).toBe(NU8);
    expect(CURRENT_UPGRADE_RELEASES).toBe(NU8_RELEASES);
  });
});

describe("versionAtLeast", () => {
  it("orders releases, pre-releases below the release they precede", () => {
    expect(versionAtLeast("7.0.0", "7.0.0")).toBe(true);
    expect(versionAtLeast("7.0.1", "7.0.0")).toBe(true);
    expect(versionAtLeast("7.0.0", "7.0.0-rc.0")).toBe(true);
    expect(versionAtLeast("7.0.0-rc.0", "7.0.0")).toBe(false);
    expect(versionAtLeast("6.9.9", "7.0.0")).toBe(false);
  });
});

describe("classifyUpgradeReadiness", () => {
  it("draws the protocol-version line exactly at ZIP 259's minimum", () => {
    expect(classifyUpgradeReadiness(group({ protocolVersion: 170_189 }), NU7, "mainnet", [])).toBe(
      "older",
    );
    expect(classifyUpgradeReadiness(group({ protocolVersion: 170_190 }), NU7, "mainnet", [])).toBe(
      "declares",
    );
    expect(classifyUpgradeReadiness(group({ protocolVersion: null }), NU7, "mainnet", [])).toBe(
      "undeclared",
    );
  });

  it("never calls the protocol version alone ready — Zakura 1.5.0 declares 170190 with NU7 unscheduled", () => {
    const zakura = group({ client: "Zakura", version: "1.6.0", protocolVersion: 170_190 });
    expect(classifyUpgradeReadiness(zakura, NU7, "mainnet", NU7_RELEASES)).toBe("declares");
  });

  it("is ready only with a release that carries the height on THIS network", () => {
    const zebra = group({ version: "7.0.0", protocolVersion: 170_190 });
    expect(classifyUpgradeReadiness(zebra, NU7, "mainnet", [MAINNET_ZEBRA])).toBe("ready");
    // Zebra 7.0.0-rc.0 activates NU7 on testnet only; it must not count on mainnet.
    const rc = group({ version: "7.0.0-rc.0", protocolVersion: 170_190 });
    expect(classifyUpgradeReadiness(rc, NU7, "mainnet", NU7_RELEASES)).toBe("declares");
    expect(releaseCarriesUpgrade("Zebra", "7.0.0-rc.0", "testnet", NU7_RELEASES)).toBe(true);
  });

  it("needs the protocol version too: a carrying release that declares less is not ready", () => {
    const odd = group({ version: "7.0.0", protocolVersion: 170_180 });
    expect(classifyUpgradeReadiness(odd, NU7, "mainnet", [MAINNET_ZEBRA])).toBe("older");
  });

  it("a release with no version cannot match the table", () => {
    expect(releaseCarriesUpgrade("Zebra", null, "mainnet", [MAINNET_ZEBRA])).toBe(false);
  });
});

describe("summarizeUpgradeReadiness", () => {
  const groups = [
    group({ client: "Zakura", version: "1.6.0", protocolVersion: 170_190, nodes: 30 }),
    group({ version: "6.4.2", protocolVersion: 170_160, nodes: 37, behindTip: 2 }),
    group({ version: "7.0.0", protocolVersion: 170_190, nodes: 5, tipUnknown: 1 }),
    group({ client: "zcashd", version: "6.12.1", protocolVersion: 170_140, nodes: 2 }),
    group({
      client: "Unidentified",
      version: null,
      protocolVersion: null,
      nodes: 1,
      tipUnknown: 1,
    }),
  ];

  it("partitions every answering node into exactly one state", () => {
    const s = summarizeUpgradeReadiness(groups, NU7, "mainnet", [MAINNET_ZEBRA]);
    expect(s.answering).toBe(75);
    expect(s.ready.numerator).toBe(5);
    expect(s.declares.numerator).toBe(30);
    expect(s.older.numerator).toBe(39);
    expect(s.undeclared.numerator).toBe(1);
    expect(
      s.ready.numerator + s.declares.numerator + s.older.numerator + s.undeclared.numerator,
    ).toBe(s.answering);
    expect(s.ready.denominator).toBe(75);
  });

  it("states the behind share over the nodes whose lag is known, never over all", () => {
    const s = summarizeUpgradeReadiness(groups, NU7, "mainnet", []);
    expect(s.tipKnown).toBe(73);
    expect(s.behindTip).toEqual({ pct: (2 / 73) * 100, numerator: 2, denominator: 73 });
  });

  it("splits per client and keeps each client's states summing to its nodes", () => {
    const s = summarizeUpgradeReadiness(groups, NU7, "mainnet", [MAINNET_ZEBRA]);
    const zebra = s.clients.find((c) => c.client === "Zebra")!;
    expect(zebra).toMatchObject({ nodes: 42, ready: 5, declares: 0, older: 37, undeclared: 0 });
    for (const c of s.clients) {
      expect(c.ready + c.declares + c.older + c.undeclared).toBe(c.nodes);
    }
  });

  it("reads every history day by the same rule as today", () => {
    const days = readinessHistory(
      [
        { day: "2026-10-03", groups },
        { day: "2026-10-04", groups: groups.slice(0, 2) },
      ],
      NU7,
      "mainnet",
      [MAINNET_ZEBRA],
    );
    expect(days.map((d) => [d.day, d.answering, d.ready, d.declares])).toEqual([
      ["2026-10-03", 75, 5, 30],
      ["2026-10-04", 67, 0, 30],
    ]);
  });
});
