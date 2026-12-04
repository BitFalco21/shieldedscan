import { describe, expect, it } from "vitest";
import {
  COUNTRY_MIN_NODES,
  HOSTING_MIN_NODES,
  NODE_OTHER_KEY,
  NODE_UNPLACED_KEY,
  countryBands,
  foldCountries,
  foldHosting,
  hostingBands,
  releaseLine,
  softwareBands,
  softwareHistory,
  type NetReleaseDay,
} from "@/domain";

const group = (client: string, version: string | null, nodes: number, pv = 170_190) => ({
  client,
  version,
  protocolVersion: pv,
  nodes,
  behindTip: 0,
  tipUnknown: 0,
});

describe("releaseLine", () => {
  it("is major.minor, or null with no parseable version", () => {
    expect(releaseLine("6.4.2")).toBe("6.4");
    expect(releaseLine("1.7.0-rc1")).toBe("1.7");
    expect(releaseLine(null)).toBeNull();
    expect(releaseLine("garbage")).toBeNull();
  });
});

describe("softwareHistory and its bands", () => {
  const history: NetReleaseDay[] = [
    {
      day: "2026-10-03",
      groups: [
        group("Zebra", "6.4.2", 30),
        group("Zebra", "6.4.1", 5, 170_160),
        group("Zakura", "1.6.0", 20),
      ],
    },
    {
      day: "2026-10-04",
      groups: [group("Zebra", "7.0.0", 12), group("Zebra", "6.4.2", 20), group("zcashd", null, 2)],
    },
  ];

  it("merges patch releases and protocol versions into one release line", () => {
    const days = softwareHistory(history);
    expect(days[0]!.groups).toEqual([
      { client: "Zebra", line: "6.4", nodes: 35 },
      { client: "Zakura", line: "1.6", nodes: 20 },
    ]);
    expect(days[1]!.answering).toBe(34);
  });

  it("names the top lines by node-days and folds the rest, every day summing to its nodes", () => {
    const bands = softwareBands(softwareHistory(history), 2);
    expect(bands.labels).toEqual(["Zebra 6.4", "Zakura 1.6", "other releases"]);
    expect(bands.keys.at(-1)).toBe(NODE_OTHER_KEY);
    bands.days.forEach((_, j) => {
      expect(bands.nodes.reduce((s, n) => s + n[j]!, 0)).toBe(bands.answering[j]);
    });
    expect(bands.nodes[2]).toEqual([0, 14]);
  });
});

describe("foldHosting and its bands", () => {
  const rows = [
    { day: "2026-11-01", asn: 24940, org: "Hetzner Online GmbH", nodes: 9 },
    { day: "2026-11-01", asn: 16276, org: "OVH SAS", nodes: HOSTING_MIN_NODES },
    { day: "2026-11-01", asn: 7018, org: "AT&T", nodes: HOSTING_MIN_NODES - 1 },
    { day: "2026-11-01", asn: 0, org: "", nodes: 4 },
    { day: "2026-11-02", asn: 24940, org: "Hetzner Online GmbH", nodes: 8 },
    { day: "2026-11-02", asn: 16276, org: "OVH SAS", nodes: 1 },
  ];

  it("never names a network under the minimum that day", () => {
    const days = foldHosting(rows);
    expect(days[0]!.networks.map((n) => n.org)).toEqual(["Hetzner Online GmbH", "OVH SAS"]);
    expect(days[0]).toMatchObject({ answering: 18, other: 2, otherNetworks: 1, unknown: 4 });
    // OVH falls to one node: folded that day, never published as a one-node row.
    expect(days[1]!.networks.map((n) => n.org)).toEqual(["Hetzner Online GmbH"]);
    expect(days[1]).toMatchObject({ other: 1, otherNetworks: 1 });
    for (const d of days) for (const n of d.networks) expect(n.nodes).toBeGreaterThanOrEqual(3);
  });

  it("draws a stable set of networks, the rest and the unknown folded, summing every day", () => {
    const bands = hostingBands(foldHosting(rows), 1);
    expect(bands.labels).toEqual(["Hetzner Online GmbH", "other networks", "no network found"]);
    expect(bands.nodes).toEqual([
      [9, 8],
      [5, 1],
      [4, 0],
    ]);
    bands.days.forEach((_, j) => {
      expect(bands.nodes.reduce((s, n) => s + n[j]!, 0)).toBe(bands.answering[j]);
    });
  });
});

describe("foldCountries and its bands", () => {
  const rows = [
    { day: "2026-12-05", country: "United States", nodes: 70 },
    { day: "2026-12-05", country: "Germany", nodes: 30 },
    { day: "2026-12-05", country: "France", nodes: COUNTRY_MIN_NODES - 1 },
    { day: "2026-12-05", country: "Qatar", nodes: 1 },
    { day: "2026-12-05", country: null, nodes: 3 },
    { day: "2026-12-04", country: "Germany", nodes: 32 },
    { day: "2026-12-04", country: "United States", nodes: 72 },
    { day: "2026-12-04", country: "France", nodes: COUNTRY_MIN_NODES },
  ];

  it("folds each day on its own: a country under the minimum that day is in other", () => {
    const days = foldCountries(rows);
    expect(days.map((d) => d.day)).toEqual(["2026-12-04", "2026-12-05"]);
    expect(days[0]!.countries.map((c) => c.country)).toEqual([
      "United States",
      "Germany",
      "France",
    ]);
    // France falls to two nodes: folded that day, never published as a two-node row.
    expect(days[1]).toEqual({
      day: "2026-12-05",
      answering: 106,
      countries: [
        { country: "United States", nodes: 70 },
        { country: "Germany", nodes: 30 },
      ],
      other: 3,
      otherCountries: 2,
      unplaced: 3,
    });
    for (const d of days) {
      expect(d.countries.reduce((s, c) => s + c.nodes, 0) + d.other + d.unplaced).toBe(d.answering);
      for (const c of d.countries) expect(c.nodes).toBeGreaterThanOrEqual(COUNTRY_MIN_NODES);
    }
  });

  it("never changes a recorded day when a later day is recorded", () => {
    const first = foldCountries(rows.filter((r) => r.day === "2026-12-04"));
    expect(foldCountries(rows)[0]).toEqual(first[0]);
  });

  it("breaks a tie by code-unit order, the same on every runtime", () => {
    const tie = [
      { day: "2026-12-05", country: "Qatar", nodes: 4 },
      { day: "2026-12-05", country: "Norway", nodes: 4 },
      { day: "2026-12-05", country: "norway", nodes: 4 },
    ];
    expect(foldCountries(tie)[0]!.countries.map((c) => c.country)).toEqual([
      "Norway",
      "Qatar",
      "norway",
    ]);
  });

  it("draws the named countries, then the rest, then the unplaced, summing every day", () => {
    const bands = countryBands(foldCountries(rows), 1);
    expect(bands.labels).toEqual(["United States", "other countries", "unplaced"]);
    expect(bands.keys.slice(-2)).toEqual([NODE_OTHER_KEY, NODE_UNPLACED_KEY]);
    expect(bands.nodes).toEqual([
      [72, 70],
      [35, 33],
      [0, 3],
    ]);
    bands.days.forEach((_, j) => {
      expect(bands.nodes.reduce((s, n) => s + n[j]!, 0)).toBe(bands.answering[j]);
    });
  });
});
