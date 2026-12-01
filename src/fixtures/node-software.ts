import {
  HOSTING_MIN_NODES,
  type BlockMarkPool,
  type BlockMarks,
  type ClientRelease,
  type ClientReleaseDay,
  type MarkCounts,
  type NetClient,
  type NetPeerSoftware,
  type NodeSoftwareProfile,
} from "@/domain";

/**
 * The per-client pages, for the fixture build. Shaped on the crawler's and the block index's real
 * figures of 30 November 2026 (chain tip 3,628,971, 25-second blocks after NU7): Zakura on 106 of
 * 210 answering nodes, its releases spread across every stop height, 80% of a week's blocks marked
 * with its blossom.
 *
 * A world of its own beside `netmap.ts`'s forty hubs, which the other `/network` tabs share: the
 * client pages read nothing from it, so each page agrees with itself.
 */

/** 2026-11-30 22:05 UTC, the instant the figures were read at. */
export const SOFTWARE_AS_OF = Date.UTC(2026, 10, 30, 22, 5) / 1000;
const ANSWERING = 210;
const WINDOW_SECONDS = 24 * 60 * 60;
const BEHIND_TIP_BLOCKS = 30;
const TIP_HEIGHT = 3_628_971;

/** [version, nodes, behind the tip, tip unknown] */
type Row = [string | null, number, number, number];

const RELEASES: Record<"Zakura" | "Zebra" | "zcashd", Row[]> = {
  Zakura: [
    ["1.9.0", 56, 0, 1],
    ["1.9.0-rc2", 14, 0, 0],
    ["1.9.0-modified", 7, 0, 0],
    ["1.8.9", 6, 0, 0],
    ["1.8.7", 6, 1, 0],
    ["1.7.0", 6, 1, 0],
    ["1.8.9-modified", 2, 0, 0],
    ["1.6.0", 2, 2, 0],
    ["1.4.0", 2, 2, 0],
    ["1.8.6", 1, 0, 0],
    ["1.8.5", 1, 0, 0],
    ["1.8.0", 1, 0, 0],
    ["1.5.0", 1, 1, 0],
    ["1.0.0", 1, 0, 0],
  ],
  Zebra: [
    ["7.1.0", 61, 1, 0],
    ["7.0.1", 15, 0, 0],
    ["7.0.0", 10, 1, 0],
    ["7.1.0-modified", 3, 0, 0],
    ["6.4.0", 6, 1, 1],
    ["6.3.0", 3, 1, 0],
    [null, 1, 0, 1],
  ],
  zcashd: [
    ["6.12.1", 2, 0, 0],
    ["6.11.0", 1, 1, 0],
  ],
};

/** [asn, org, nodes] — named networks, then the rest folded. */
const HOSTING: Record<
  keyof typeof RELEASES,
  { named: [number, string, number][]; other: number; otherNetworks: number; unknown: number }
> = {
  Zakura: {
    named: [
      [16276, "OVH SAS", 23],
      [14061, "DigitalOcean, LLC", 22],
      [16509, "Amazon.com, Inc.", 9],
      [396982, "Google LLC", 8],
      [24940, "Hetzner Online GmbH", 6],
      [197540, "netcup GmbH", 5],
    ],
    other: 31,
    otherNetworks: 19,
    unknown: 2,
  },
  Zebra: {
    named: [
      [24940, "Hetzner Online GmbH", 21],
      [14061, "DigitalOcean, LLC", 15],
      [16276, "OVH SAS", 12],
      [16509, "Amazon.com, Inc.", 7],
      [20473, "The Constant Company, LLC", 5],
      [51167, "Contabo GmbH", 4],
      [63949, "Akamai Connected Cloud", 3],
    ],
    other: 30,
    otherNetworks: 22,
    unknown: 2,
  },
  zcashd: { named: [], other: 3, otherNetworks: 2, unknown: 0 },
};

const COUNTRIES: Record<keyof typeof RELEASES, [string | null, number][]> = {
  Zakura: [
    ["United States", 39],
    ["Germany", 12],
    ["France", 10],
    ["Canada", 7],
    ["Hong Kong", 6],
    ["Australia", 5],
    ["Singapore", 4],
    ["Finland", 4],
    ["United Kingdom", 5],
    ["The Netherlands", 4],
    ["Japan", 3],
    ["Poland", 2],
    ["Switzerland", 2],
    ["Brazil", 1],
    [null, 2],
  ],
  Zebra: [
    ["Germany", 28],
    ["United States", 26],
    ["France", 11],
    ["Finland", 6],
    ["The Netherlands", 5],
    ["Singapore", 4],
    ["Canada", 4],
    ["Japan", 3],
    ["United Kingdom", 3],
    ["Ukraine", 2],
    ["India", 2],
    ["Oman", 1],
    ["Russia", 1],
    ["South Korea", 1],
    [null, 2],
  ],
  zcashd: [
    ["Germany", 2],
    ["Japan", 1],
  ],
};

/**
 * Weekly shares by release line, oldest first, from the record the crawler keeps; the days in
 * between are interpolated. Each entry is [days before the newest, share of each version].
 */
const ZAKURA_SHARES: Array<[number, Record<string, number>]> = [
  [56, { "1.6.0": 0.593, "1.5.0": 0.307, "1.4.0": 0.1 }],
  [49, { "1.7.0": 0.096, "1.6.0": 0.699, "1.5.0": 0.15, "1.4.0": 0.055 }],
  [42, { "1.7.0": 0.334, "1.6.0": 0.479, "1.5.0": 0.13, "1.4.0": 0.057 }],
  [35, { "1.8.0": 0.003, "1.7.0": 0.768, "1.6.0": 0.102, "1.5.0": 0.08, "1.4.0": 0.047 }],
  [28, { "1.8.5": 0.65, "1.7.0": 0.247, "1.6.0": 0.027, "1.5.0": 0.05, "1.4.0": 0.026 }],
  [21, { "1.8.7": 0.863, "1.7.0": 0.064, "1.6.0": 0.021, "1.5.0": 0.03, "1.4.0": 0.022 }],
  [14, { "1.9.0-rc2": 0.016, "1.8.9": 0.874, "1.7.0": 0.052, "1.6.0": 0.019, "1.4.0": 0.039 }],
  [7, { "1.9.0-rc2": 0.261, "1.8.9": 0.611, "1.7.0": 0.059, "1.6.0": 0.023, "1.4.0": 0.046 }],
  [4, { "1.9.0-rc2": 0.27, "1.8.9": 0.6, "1.7.0": 0.06, "1.6.0": 0.03, "1.4.0": 0.04 }],
  [
    3,
    {
      "1.9.0": 0.05,
      "1.9.0-rc2": 0.25,
      "1.8.9": 0.57,
      "1.7.0": 0.06,
      "1.6.0": 0.03,
      "1.4.0": 0.04,
    },
  ],
  [
    0,
    {
      "1.9.0": 0.528,
      "1.9.0-rc2": 0.132,
      "1.9.0-modified": 0.066,
      "1.8.9": 0.16,
      "1.7.0": 0.057,
      "1.6.0": 0.019,
      "1.4.0": 0.038,
    },
  ],
];

const ZEBRA_SHARES: Array<[number, Record<string, number>]> = [
  [56, { "6.3.0": 0.6, "6.2.3": 0.3, "5.1.0": 0.1 }],
  [35, { "6.4.0": 0.55, "6.3.0": 0.35, "5.1.0": 0.1 }],
  [21, { "7.0.0": 0.48, "6.4.0": 0.4, "6.3.0": 0.12 }],
  [14, { "7.0.1": 0.4, "7.0.0": 0.35, "6.4.0": 0.2, "6.3.0": 0.05 }],
  [10, { "7.1.0": 0.08, "7.0.1": 0.4, "7.0.0": 0.3, "6.4.0": 0.17, "6.3.0": 0.05 }],
  [2, { "7.1.0": 0.52, "7.0.1": 0.2, "7.0.0": 0.15, "6.4.0": 0.1, "6.3.0": 0.03 }],
  [0, { "7.1.0": 0.62, "7.0.1": 0.15, "7.0.0": 0.1, "6.4.0": 0.07, "6.3.0": 0.06 }],
];

const DAY_MS = 86_400_000;
const newestDay = new Date(SOFTWARE_AS_OF * 1000).toISOString().slice(0, 10);

/** One day per day back to the first keyframe, each version's share linearly between keyframes. */
function history(
  keyframes: Array<[number, Record<string, number>]>,
  nodes: number,
): ClientReleaseDay[] {
  const days: ClientReleaseDay[] = [];
  const first = keyframes[0]![0];
  for (let back = first; back >= 0; back -= 1) {
    const after = keyframes.findIndex(([b]) => b <= back);
    const [b1, s1] = keyframes[after]!;
    const [b0, s0] = after > 0 ? keyframes[after - 1]! : keyframes[after]!;
    const t = b0 === b1 ? 1 : (b0 - back) / (b0 - b1);
    const versions = new Set([...Object.keys(s0), ...Object.keys(s1)]);
    const releases = [...versions]
      .map((version) => ({
        version,
        nodes: Math.round(((s0[version] ?? 0) * (1 - t) + (s1[version] ?? 0) * t) * nodes),
      }))
      .filter((r) => r.nodes > 0)
      .sort((a, b) => b.nodes - a.nodes || a.version.localeCompare(b.version));
    const day = new Date(Date.parse(`${newestDay}T00:00:00Z`) - back * DAY_MS)
      .toISOString()
      .slice(0, 10);
    days.push({ day, nodes: releases.reduce((s, r) => s + r.nodes, 0), releases });
  }
  return days;
}

const HISTORY: Record<keyof typeof RELEASES, ClientReleaseDay[]> = {
  Zakura: history(ZAKURA_SHARES, 100),
  Zebra: history(ZEBRA_SHARES, 96),
  zcashd: history(
    [
      [56, { "6.11.0": 0.5, "6.12.1": 0.5 }],
      [0, { "6.11.0": 0.34, "6.12.1": 0.66 }],
    ],
    3,
  ),
};

const isFixtureClient = (client: NetClient): client is keyof typeof RELEASES =>
  client === "Zakura" || client === "Zebra" || client === "zcashd";

export function getNodeSoftwareProfile(client: NetClient): NodeSoftwareProfile {
  const known = isFixtureClient(client);
  const releases: ClientRelease[] = known
    ? RELEASES[client].map(([version, nodes, behindTip, tipUnknown]) => ({
        version,
        nodes,
        behindTip,
        tipUnknown,
      }))
    : [];
  const hosting = known ? HOSTING[client] : { named: [], other: 0, otherNetworks: 0, unknown: 0 };
  return {
    basis: "floor",
    client,
    windowSeconds: WINDOW_SECONDS,
    answering: ANSWERING,
    nodes: releases.reduce((s, r) => s + r.nodes, 0),
    behindTipBlocks: BEHIND_TIP_BLOCKS,
    releases,
    history: known ? HISTORY[client] : [],
    hosting: {
      minNodes: HOSTING_MIN_NODES,
      networks: hosting.named.map(([asn, org, nodes]) => ({ asn, org, nodes })),
      other: hosting.other,
      otherNetworks: hosting.otherNetworks,
      unknown: hosting.unknown,
    },
    countries: (known ? COUNTRIES[client] : [])
      .map(([country, count]) => ({ country, count }))
      .sort((a, b) => b.count - a.count || (a.country ?? "~").localeCompare(b.country ?? "~")),
    asOf: SOFTWARE_AS_OF,
  };
}

/** [pool, blocks, share Zakura, share Zebra] — the rest carry no mark. */
const POOLS: Array<[BlockMarkPool, number, number, number]> = [
  ["viabtc", 7165, 0.597, 0.403],
  ["foundry", 5770, 0.958, 0.042],
  ["f2pool", 3419, 1, 0],
  ["luxor", 2986, 0.996, 0.004],
  ["shielded", 1611, 1, 0],
  ["antpool", 1348, 1, 0],
  ["2miners", 1011, 0, 0],
  ["unattributed", 275, 0.04, 0.538],
  ["kupool", 270, 0.978, 0.022],
  ["kryptex", 220, 0, 1],
  ["nicehash", 115, 0, 0],
  ["mining-dutch", 27, 1, 0],
];

/** [Monday, Zakura, Zebra, all blocks] — complete weeks, the week NU7 activated in the middle. */
const WEEKS: Array<[string, number, number, number]> = [
  ["2026-09-28", 4985, 2521, 8016],
  ["2026-10-05", 5051, 2442, 8029],
  ["2026-10-12", 5686, 1813, 8031],
  ["2026-10-19", 6388, 1059, 8030],
  ["2026-10-26", 6661, 880, 8028],
  ["2026-11-02", 11386, 2235, 14530],
  ["2026-11-09", 18640, 3985, 24200],
  ["2026-11-16", 19020, 3861, 24162],
  ["2026-11-23", 19507, 3483, 24205],
];
/** The last block of the newest complete week (Sunday 29 November, 23:59 UTC). */
const LAST_WEEK_END = 3_625_800;

const counts = (blocks: number, zakura: number, zebra: number): MarkCounts => ({
  blocks,
  zakura,
  zebra,
  none: blocks - zakura - zebra,
});

export function getBlockMarks(): BlockMarks {
  const pools = POOLS.map(([pool, blocks, z, b]) => {
    const zakura = Math.round(blocks * z);
    const zebra = Math.min(blocks - zakura, Math.round(blocks * b));
    return { pool, ...counts(blocks, zakura, zebra) };
  });
  const sum = (k: keyof MarkCounts) => pools.reduce((s, p) => s + p[k], 0);
  const weeks: BlockMarks["weeks"] = [];
  let end = LAST_WEEK_END;
  for (const [weekStart, z, b, total] of [...WEEKS].reverse()) {
    weeks.unshift({
      weekStart,
      fromHeight: end - total + 1,
      toHeight: end,
      ...counts(total, z, b),
    });
    end -= total;
  }
  const blocks = sum("blocks");
  return {
    windowDays: 7,
    fromHeight: TIP_HEIGHT - blocks + 1,
    toHeight: TIP_HEIGHT,
    tipHeight: TIP_HEIGHT,
    spacingSeconds: 25.0,
    totals: counts(blocks, sum("zakura"), sum("zebra")),
    pools,
    weeks,
    asOf: SOFTWARE_AS_OF,
  };
}

export function getPeerSoftware(): NetPeerSoftware {
  const releases: NetPeerSoftware["releases"] = [
    { client: "Zebra", version: "7.1.0", count: 190 },
    { client: "Zakura", version: "1.9.0", count: 71 },
    { client: "Zebra", version: "7.0.1", count: 50 },
    { client: "Zakura", version: "1.9.0-rc2", count: 30 },
    { client: "Zebra", version: "7.0.0", count: 28 },
    { client: "Zakura", version: "1.8.9", count: 20 },
    { client: "Zakura", version: "1.8.7", count: 14 },
    { client: "Zebra", version: "6.4.0", count: 10 },
    { client: "Zakura", version: "1.7.0", count: 10 },
    { client: "Zakura", version: "1.9.0-modified", count: 10 },
    { client: "Zakura", version: "1.8.9-modified", count: 4 },
    { client: "Zakura", version: "1.6.0", count: 3 },
    { client: "Seeder", version: "0.4.2", count: 3 },
    { client: "zcashd", version: "6.12.1", count: 2 },
  ];
  return {
    basis: "ours",
    count: 449,
    reported: releases.reduce((s, r) => s + r.count, 0),
    releases,
    asOf: SOFTWARE_AS_OF,
  };
}
