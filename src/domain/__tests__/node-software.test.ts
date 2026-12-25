import { describe, expect, it } from "vitest";
import {
  NODE_SOFTWARE,
  ZAKURA_COINBASE_MARK,
  ZAKURA_STOP_HEIGHTS,
  ZEBRA_COINBASE_MARK,
  estimateStop,
  halfwayTimes,
  newestRelease,
  minerNodeSoftware,
  nodeSoftwareBySlug,
  releaseGroups,
  upcomingStops,
  upgradeCountdown,
  weeklyReleaseShares,
  zakuraStopOf,
  type ClientRelease,
  type ClientReleaseDay,
} from "@/domain";

const rel = (version: string | null, nodes: number): ClientRelease => ({
  version,
  nodes,
  behindTip: 0,
  tipUnknown: 0,
});

/** The answering Zakura nodes of 30 November 2026, release by release. */
const ZAKURA_NOV_30: ClientRelease[] = [
  rel("1.9.0", 56),
  rel("1.9.0-rc2", 14),
  rel("1.9.0-modified", 7),
  rel("1.8.9", 6),
  rel("1.8.9-modified", 2),
  rel("1.8.7", 6),
  rel("1.8.6", 1),
  rel("1.8.5", 1),
  rel("1.8.0", 1),
  rel("1.7.0", 6),
  rel("1.6.0", 2),
  rel("1.5.0", 1),
  rel("1.4.0", 2),
  rel("1.0.0", 1),
];
const TIP = 3_628_971;

describe("coinbase marks", () => {
  it("reads the blossom before the zebra, so a tag with both counts once, as Zakura", () => {
    expect(minerNodeSoftware(`Foundry ${ZAKURA_COINBASE_MARK}`)).toBe("zakura");
    expect(minerNodeSoftware(ZEBRA_COINBASE_MARK)).toBe("zebra");
    expect(minerNodeSoftware(`${ZEBRA_COINBASE_MARK}${ZAKURA_COINBASE_MARK}`)).toBe("zakura");
    expect(minerNodeSoftware("/Mined by Luxor/")).toBeNull();
    expect(minerNodeSoftware(null)).toBeNull();
  });

  it("zcashd stamps no mark; Zakura and Zebra each stamp their own", () => {
    expect(NODE_SOFTWARE.map((s) => [s.slug, s.mark])).toEqual([
      ["zakura", "zakura"],
      ["zebra", "zebra"],
      ["zcashd", null],
    ]);
    expect(nodeSoftwareBySlug("zakura")?.client).toBe("Zakura");
    expect(nodeSoftwareBySlug("other")).toBeNull();
  });
});

describe("Zakura stop heights", () => {
  it("each uncapped release stops at its release height plus EOS_PANIC_AFTER days of 1,152 blocks", () => {
    const days: Record<string, number> = { "1.4.0": 21, "1.5.0": 30, "1.6.0": 30 };
    for (const [version, d] of Object.entries(days)) {
      const s = ZAKURA_STOP_HEIGHTS.find((x) => x.version === version)!;
      expect(s.stopHeight).toBe(s.releaseHeight + d * 1_152);
    }
  });

  it("capped releases sit at or under their cap and above their release height", () => {
    for (const s of ZAKURA_STOP_HEIGHTS) {
      expect(s.stopHeight).toBeGreaterThan(s.releaseHeight);
      expect(s.source).toBe(`end_of_support.rs at tag v${s.version}`);
      expect(s.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect(zakuraStopOf("1.9.0-rc2")).toMatchObject({
      kind: "height",
      stop: { stopHeight: 3_643_309 },
    });
  });

  it("refuses to read an own build or an untagged release, never extrapolating", () => {
    expect(zakuraStopOf("1.9.0-modified")).toEqual({ kind: "unreadable", reason: "own build" });
    expect(zakuraStopOf("1.0.0")).toEqual({ kind: "unreadable", reason: "not in our table" });
    expect(zakuraStopOf("1.10.0")).toEqual({ kind: "unreadable", reason: "not in our table" });
    expect(zakuraStopOf(null)).toEqual({ kind: "unreadable", reason: "not in our table" });
  });
});

describe("upgradeCountdown", () => {
  const c = upgradeCountdown(ZAKURA_NOV_30, TIP);

  it("puts every readable node in exactly one bucket and counts the rest as unreadable", () => {
    expect(c.stopped.nodes).toBe(5);
    expect(c.sooner.nodes).toBe(35);
    expect(c.atLatest.nodes).toBe(56);
    expect(c.unreadable).toBe(10);
    const total = ZAKURA_NOV_30.reduce((s, r) => s + r.nodes, 0);
    expect(c.stopped.nodes + c.sooner.nodes + c.atLatest.nodes + c.unreadable).toBe(total);
  });

  it("names the latest plain release and the height each bucket has stopped by", () => {
    expect(c.latest?.version).toBe("1.9.0");
    expect(c.atLatest.byHeight).toBe(3_660_343);
    expect(c.sooner.byHeight).toBe(3_643_309);
    expect(c.sooner.versions).toEqual(
      expect.arrayContaining(["1.9.0-rc2", "1.8.9", "1.8.0", "1.7.0"]),
    );
    expect(c.stopped.versions).toEqual(["1.6.0", "1.5.0", "1.4.0"]);
  });

  it("orders rows newest first with unreadable rows last", () => {
    expect(c.rows[0]!.version).toBe("1.9.0");
    expect(c.rows.slice(-3).every((r) => r.stop.kind === "unreadable")).toBe(true);
  });

  it("lists the distinct heights still ahead, merging releases that share a cap", () => {
    expect(upcomingStops(c, TIP)).toEqual([
      { stopHeight: 3_640_098, nodes: 6, versions: ["1.7.0"] },
      {
        stopHeight: 3_643_309,
        nodes: 29,
        versions: ["1.9.0-rc2", "1.8.9", "1.8.7", "1.8.6", "1.8.5", "1.8.0"],
      },
      { stopHeight: 3_660_343, nodes: 56, versions: ["1.9.0"] },
    ]);
  });

  it("past the latest stop, every readable node has stopped", () => {
    const late = upgradeCountdown(ZAKURA_NOV_30, 3_700_000);
    expect(late.stopped.nodes).toBe(96);
    expect(late.sooner.nodes + late.atLatest.nodes).toBe(0);
  });

  it("estimates a stop date only ahead of the tip and only with a measured spacing", () => {
    expect(estimateStop(3_660_343, TIP, 25, 1_000)).toEqual({
      blocksLeft: 31_372,
      at: 1_000 + 31_372 * 25,
    });
    expect(estimateStop(3_504_731, TIP, 25, 1_000).at).toBeNull();
    expect(estimateStop(3_660_343, TIP, null, 1_000).at).toBeNull();
  });
});

const day = (d: string, releases: Array<[string | null, number]>): ClientReleaseDay => ({
  day: d,
  nodes: releases.reduce((s, [, n]) => s + n, 0),
  releases: releases.map(([version, nodes]) => ({ version, nodes })),
});

const HISTORY: ClientReleaseDay[] = [
  day("2026-11-16", [
    ["1.8.9", 8],
    ["1.7.0", 1],
    ["1.4.0", 1],
  ]),
  day("2026-11-23", [
    ["1.9.0-rc2", 2],
    ["1.8.9", 6],
    ["1.7.0", 1],
    ["1.4.0", 1],
  ]),
  day("2026-11-27", [
    ["1.9.0", 1],
    ["1.9.0-rc2", 2],
    ["1.8.9", 5],
    ["1.7.0", 1],
    ["1.4.0", 1],
  ]),
  day("2026-11-29", [
    ["1.9.0", 4],
    ["1.9.0-rc2", 2],
    ["1.8.9", 2],
    ["1.7.0", 1],
    [null, 1],
  ]),
  day("2026-11-30", [
    ["1.9.0", 6],
    ["1.9.0-modified", 1],
    ["1.8.9", 1],
    ["1.7.0", 1],
    ["1.4.0", 1],
  ]),
];

describe("release groups and weekly shares", () => {
  it("groups the newest release alone, pre-releases with own builds, then lines, then the rest", () => {
    const { groups, groupOf } = releaseGroups(HISTORY);
    expect(groups.map((g) => g.label)).toEqual([
      "1.9.0",
      "pre-releases · own builds",
      "1.8.x",
      "1.7.x",
      "1.4.x",
      "older or none",
    ]);
    expect(groupOf("1.9.0-modified")).toBe("pre");
    expect(groupOf(null)).toBe("older");
  });

  it("samples one day a week back from the newest and its shares sum to one", () => {
    const w = weeklyReleaseShares(HISTORY);
    expect(w.weeks.map((x) => x.day)).toEqual(["2026-11-16", "2026-11-23", "2026-11-30"]);
    for (const x of w.weeks) expect(x.shares.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
    expect(w.weeks.at(-1)!.shares[0]).toBeCloseTo(0.6, 9);
  });

  it("times a release from first seen to half of the client's nodes, and says when it has not", () => {
    expect(halfwayTimes(HISTORY)).toEqual([
      { version: "1.9.0", firstSeen: "2026-11-27", halfOn: "2026-11-30", days: 3 },
      { version: "1.8.9", firstSeen: "2026-11-16", halfOn: "2026-11-16", days: 0 },
    ]);
    const young = halfwayTimes(HISTORY.slice(0, 3));
    expect(young[0]!.version).toBe("1.8.9");
  });

  it("does not let one or two nodes name the newest release", () => {
    const real = { version: "1.9.0", nodes: 12 };
    expect(newestRelease([real, { version: "9999.0.0", nodes: 2 }])).toBe("1.9.0");
    expect(newestRelease([real, { version: "1.10.0", nodes: 3 }])).toBe("1.10.0");
    // A client only a few nodes run still has a newest release.
    expect(newestRelease([{ version: "0.4.0", nodes: 1 }])).toBe("0.4.0");
  });
});
