import type { CoinbaseMark } from "./mining";
import type { MiningPoolId } from "./mining-pools";
import { compareVersionsDesc, type NetClient } from "./netmap";
import { releaseLine } from "./node-history";

/**
 * One node implementation at a time: its answering nodes and the releases they run, the blocks
 * its mark appears in, and, for Zakura, the block heights at which each release stops.
 *
 * Everything about a node is what it said in its handshake; the one measurement is its tip lag
 * (`server/netmap/releases.ts`). A coinbase mark is what the coinbase says built the block
 * template, and a pool can strip or add it, so a share of marked blocks is the coinbase's word
 * rather than a census of the software miners run.
 */

/** The implementations with a page of their own, by URL segment. */
export type NodeSoftwareSlug = "zakura" | "zebra" | "zcashd";

export interface NodeSoftware {
  slug: NodeSoftwareSlug;
  /** The client name the crawler classifies a user agent to (`classifyUserAgent`). */
  client: NetClient;
  /** The mark its nodes stamp into a coinbase they build, or null: zcashd stamps none. */
  mark: CoinbaseMark | null;
}

/** In tab order. */
export const NODE_SOFTWARE: readonly NodeSoftware[] = [
  { slug: "zakura", client: "Zakura", mark: "zakura" },
  { slug: "zebra", client: "Zebra", mark: "zebra" },
  { slug: "zcashd", client: "zcashd", mark: null },
];

/** The page for a URL segment, or null: an unknown segment is a 404, never a guess. */
export function nodeSoftwareBySlug(slug: string): NodeSoftware | null {
  return NODE_SOFTWARE.find((s) => s.slug === slug) ?? null;
}

// ---------------------------------------------------------------- the wire shapes

/** One release of one client among its answering nodes, protocol versions merged. */
export interface ClientRelease {
  /** Null when the node declared no parseable version. */
  version: string | null;
  nodes: number;
  /** Nodes more than `behindTipBlocks` behind our tip at their last answer. */
  behindTip: number;
  /** Nodes whose lag cannot be stated. */
  tipUnknown: number;
}

/** One UTC day of the crawler's release record, for one client. */
export interface ClientReleaseDay {
  day: string;
  /** This client's answering nodes that day; the releases sum to it. */
  nodes: number;
  releases: Array<{ version: string | null; nodes: number }>;
}

/**
 * One client's answering nodes, from the same snapshot every `/network` tab reads: what they
 * run, where GeoIP places them, and which networks host them. Hosting networks with fewer than
 * `hosting.minNodes` of this client's nodes are folded into `other`, never named.
 */
export interface NodeSoftwareProfile {
  basis: "floor";
  /** Echoed: the client the route answered for. */
  client: NetClient;
  windowSeconds: number;
  /** Every answering node, any client: the denominator of this client's share. */
  answering: number;
  /** This client's answering nodes. */
  nodes: number;
  behindTipBlocks: number;
  /** Most nodes first. */
  releases: ClientRelease[];
  /** Oldest first, from the day the crawler began recording. */
  history: ClientReleaseDay[];
  hosting: {
    minNodes: number;
    networks: Array<{ asn: number; org: string; nodes: number }>;
    other: number;
    otherNetworks: number;
    /** Nodes with no network found (Tor, or not yet enriched). */
    unknown: number;
  };
  /** GeoIP's country for each node, most first; null is a node GeoIP could not place. */
  countries: Array<{ country: string | null; count: number }>;
  asOf: number;
}

/** Blocks by the mark in their coinbase. `none` carries neither mark. */
export interface MarkCounts {
  blocks: number;
  zakura: number;
  zebra: number;
  none: number;
}

/**
 * A row of the pool table: a reviewed mining pool (by payout address, `MINING_POOL_LABELS`),
 * every other transparent payout as `unattributed`, a shielded coinbase as `shielded`.
 */
export type BlockMarkPool = MiningPoolId | "unattributed" | "shielded";

/** Who built the last days' blocks, by coinbase mark, and the same week by week. */
export interface BlockMarks {
  windowDays: number;
  fromHeight: number;
  toHeight: number;
  /** Our index's newest block at the read: the height every countdown counts from. */
  tipHeight: number;
  /** Measured seconds per block over the window; null below two blocks. */
  spacingSeconds: number | null;
  totals: MarkCounts;
  /** Most blocks first. */
  pools: Array<MarkCounts & { pool: BlockMarkPool }>;
  /** Complete UTC weeks (Monday to Sunday), oldest first. */
  weeks: Array<MarkCounts & { weekStart: string; fromHeight: number; toHeight: number }>;
  asOf: number;
}

/**
 * Our own node's peers by the software they told it they run (`getpeerinfo`'s `subver`). One
 * node's view, marked `basis: "ours"` and never added to a crawl count.
 */
export interface NetPeerSoftware {
  basis: "ours";
  /** Every peer our node holds. */
  count: number;
  /** Peers that reported a user agent; the releases sum to it. */
  reported: number;
  releases: Array<{ client: NetClient; version: string | null; count: number }>;
  asOf: number;
}

// ---------------------------------------------------------------- stop heights

/**
 * A Zakura release refuses to run past a height written in its source
 * (`crates/zakurad/src/components/sync/end_of_support.rs`): the release height plus
 * `EOS_PANIC_AFTER` days of blocks, and from 1.7.0 never past a fixed mainnet cap. Read from each
 * tag's source; a release not in this table states no height.
 */
export interface StopHeight {
  version: string;
  /** `ESTIMATED_RELEASE_HEIGHT` in that tag. */
  releaseHeight: number;
  /** The height past which the release refuses to run on mainnet. */
  stopHeight: number;
  source: string;
  verifiedOn: string;
}

const eos = (version: string, releaseHeight: number, stopHeight: number): StopHeight => ({
  version,
  releaseHeight,
  stopHeight,
  source: `end_of_support.rs at tag v${version}`,
  verifiedOn: "2026-11-30",
});

/**
 * 1.4.0 to 1.6.0 stop at release + EOS_PANIC_AFTER × 1,152 (21, 30 and 30 days); from 1.7.0 the
 * stop is `MAINNET_EOS_HEIGHT`, the cap, which 1.8.x and 1.9.0-rc2 share. 1.0.0 has no tag to read,
 * and 1.9.1 had none on 2026-11-30.
 */
export const ZAKURA_STOP_HEIGHTS: readonly StopHeight[] = [
  eos("1.4.0", 3_480_539, 3_504_731),
  eos("1.5.0", 3_494_121, 3_528_681),
  eos("1.6.0", 3_501_907, 3_536_467),
  eos("1.7.0", 3_527_516, 3_640_098),
  eos("1.8.0", 3_540_067, 3_643_309),
  eos("1.8.1", 3_542_067, 3_643_309),
  eos("1.8.2", 3_542_467, 3_643_309),
  eos("1.8.3", 3_543_667, 3_643_309),
  eos("1.8.4", 3_544_467, 3_643_309),
  eos("1.8.5", 3_545_947, 3_643_309),
  eos("1.8.6", 3_559_602, 3_643_309),
  eos("1.8.7", 3_573_519, 3_643_309),
  eos("1.8.8", 3_575_919, 3_643_309),
  eos("1.8.9", 3_583_758, 3_643_309),
  eos("1.9.0-rc2", 3_611_814, 3_643_309),
  eos("1.9.0", 3_621_814, 3_660_343),
];

/** Why a release states no stop height. */
export type StopUnreadable =
  /** An operator's own build: its source is not the tag's. */
  | "own build"
  /** No version, or a version with no tag in the table. */
  | "not in our table";

export type ReleaseStop =
  { kind: "height"; stop: StopHeight } | { kind: "unreadable"; reason: StopUnreadable };

/** A version's stop height, read only from `ZAKURA_STOP_HEIGHTS`; never extrapolated. */
export function zakuraStopOf(version: string | null): ReleaseStop {
  if (version !== null && /-modified$/.test(version)) {
    return { kind: "unreadable", reason: "own build" };
  }
  const stop =
    version === null ? undefined : ZAKURA_STOP_HEIGHTS.find((s) => s.version === version);
  return stop ? { kind: "height", stop } : { kind: "unreadable", reason: "not in our table" };
}

/** A stop height's distance from the tip, and when it falls at the measured pace. */
export interface StopEstimate {
  blocksLeft: number;
  /** Unix seconds, an estimate; null without a measured spacing. */
  at: number | null;
}

export function estimateStop(
  stopHeight: number,
  tipHeight: number,
  spacingSeconds: number | null,
  asOf: number,
): StopEstimate {
  const blocksLeft = stopHeight - tipHeight;
  return {
    blocksLeft,
    at:
      spacingSeconds === null || blocksLeft <= 0
        ? null
        : Math.round(asOf + blocksLeft * spacingSeconds),
  };
}

export interface CountdownRow {
  version: string | null;
  nodes: number;
  stop: ReleaseStop;
}

export interface CountdownBucket {
  nodes: number;
  /** Versions in the bucket, newest first. */
  versions: string[];
  /** The bucket's last stop height: the height by which all of it has stopped. */
  byHeight: number | null;
}

export interface UpgradeCountdown {
  /** Every row, newest version first; unreadable rows last. */
  rows: CountdownRow[];
  /** The newest release (no pre-release suffix) in the table that a node runs, and its stop. */
  latest: StopHeight | null;
  /** Stop height at or below the tip. */
  stopped: CountdownBucket;
  /** Stopping above the tip and before the latest release's height. */
  sooner: CountdownBucket;
  /** Stopping at the latest release's height. */
  atLatest: CountdownBucket;
  /** Nodes whose stop height cannot be read: excluded from the three buckets. */
  unreadable: number;
}

const bucket = (rows: CountdownRow[]): CountdownBucket => ({
  nodes: rows.reduce((s, r) => s + r.nodes, 0),
  versions: rows.map((r) => r.version ?? "no version"),
  byHeight: rows.reduce<number | null>(
    (m, r) => (r.stop.kind === "height" ? Math.max(m ?? 0, r.stop.stop.stopHeight) : m),
    null,
  ),
});

const isRelease = (v: string) => /^\d+\.\d+\.\d+$/.test(v);

/**
 * Zakura's releases against the tip: which have stopped, which stop before the latest release,
 * which stop with it. "Latest" is the newest plain release among those nodes run that has a row
 * in the table, so a release nobody runs yet does not move the buckets.
 */
export function upgradeCountdown(
  releases: readonly ClientRelease[],
  tipHeight: number,
): UpgradeCountdown {
  const rows: CountdownRow[] = releases
    .filter((r) => r.nodes > 0)
    .map((r) => ({ version: r.version, nodes: r.nodes, stop: zakuraStopOf(r.version) }))
    .sort((a, b) => {
      if (a.stop.kind !== b.stop.kind) return a.stop.kind === "height" ? -1 : 1;
      if (a.version === null || b.version === null) return a.version === null ? 1 : -1;
      return compareVersionsDesc(a.version, b.version);
    });
  const readable = rows.filter(
    (r): r is CountdownRow & { stop: { kind: "height"; stop: StopHeight } } =>
      r.stop.kind === "height",
  );
  const latest =
    readable.map((r) => r.stop.stop).find((s) => isRelease(s.version)) ??
    readable[0]?.stop.stop ??
    null;
  const latestStop = latest?.stopHeight ?? Infinity;
  const stopped = readable.filter((r) => r.stop.stop.stopHeight <= tipHeight);
  const sooner = readable.filter(
    (r) => r.stop.stop.stopHeight > tipHeight && r.stop.stop.stopHeight < latestStop,
  );
  const atLatest = readable.filter(
    (r) => r.stop.stop.stopHeight > tipHeight && r.stop.stop.stopHeight >= latestStop,
  );
  return {
    rows,
    latest,
    stopped: bucket(stopped),
    sooner: bucket(sooner),
    atLatest: bucket(atLatest),
    unreadable: rows.filter((r) => r.stop.kind === "unreadable").reduce((s, r) => s + r.nodes, 0),
  };
}

/** The distinct stop heights still ahead of the tip, with how many nodes stop at each. */
export function upcomingStops(
  countdown: UpgradeCountdown,
  tipHeight: number,
): Array<{ stopHeight: number; nodes: number; versions: string[] }> {
  const byHeight = new Map<number, { nodes: number; versions: string[] }>();
  for (const r of countdown.rows) {
    if (r.stop.kind !== "height" || r.stop.stop.stopHeight <= tipHeight) continue;
    const e = byHeight.get(r.stop.stop.stopHeight) ?? { nodes: 0, versions: [] };
    e.nodes += r.nodes;
    e.versions.push(r.version ?? "no version");
    byHeight.set(r.stop.stop.stopHeight, e);
  }
  return [...byHeight.entries()]
    .map(([stopHeight, e]) => ({ stopHeight, ...e }))
    .sort((a, b) => a.stopHeight - b.stopHeight);
}

// ---------------------------------------------------------------- releases over time

/** Whether a version is a pre-release or an operator's own build. */
export function isPrereleaseOrOwnBuild(version: string): boolean {
  return /-/.test(version);
}

/**
 * How many nodes must run a version before it can be the newest release seen. A version is
 * whatever a node says it is, so one node could otherwise name a release nobody published.
 */
const MIN_NODES_FOR_NEWEST = 3;

/** The versions enough nodes ran on one of `days`; every plain release when none qualifies. */
function establishedReleases(
  days: ReadonlyArray<ReadonlyArray<{ version: string | null; nodes: number }>>,
): string[] {
  const plain = new Set<string>();
  const established = new Set<string>();
  for (const releases of days) {
    for (const { version, nodes } of releases) {
      if (version === null || !isRelease(version)) continue;
      plain.add(version);
      if (nodes >= MIN_NODES_FOR_NEWEST) established.add(version);
    }
  }
  return [...(established.size > 0 ? established : plain)].sort(compareVersionsDesc);
}

/** The newest plain release this client's nodes ran on the newest recorded day, or today. */
export function newestRelease(
  releases: ReadonlyArray<{ version: string | null; nodes: number }>,
): string | null {
  return establishedReleases([releases])[0] ?? null;
}

/** Whether nothing newer was seen at all, however few nodes ran it. */
export function isNewestSeen(
  releases: ReadonlyArray<{ version: string | null }>,
  version: string,
): boolean {
  return !releases.some(
    (r) =>
      r.version !== null && isRelease(r.version) && compareVersionsDesc(r.version, version) < 0,
  );
}

export interface ReleaseGroup {
  key: string;
  label: string;
}

const PRE_KEY = "pre";
const OLDER_KEY = "older";
const LINE_GROUPS = 3;

/**
 * The bands the release chart draws: the newest release alone, pre-releases and own builds
 * together, the next three release lines (`major.minor`), then everything older or undeclared.
 * Computed once over the whole history so a band keeps its meaning week to week.
 */
export function releaseGroups(history: readonly ClientReleaseDay[]): {
  groups: ReleaseGroup[];
  groupOf: (version: string | null) => string;
} {
  const last = history.at(-1);
  const newest = newestRelease(last?.releases ?? []);
  const lines = new Set<string>();
  for (const d of history) {
    for (const r of d.releases) {
      if (r.version === null || isPrereleaseOrOwnBuild(r.version) || r.version === newest) continue;
      const line = releaseLine(r.version);
      if (line !== null) lines.add(line);
    }
  }
  const keptLines = [...lines]
    .sort((a, b) => compareVersionsDesc(`${a}.0`, `${b}.0`))
    .slice(0, LINE_GROUPS);
  const groups: ReleaseGroup[] = [
    ...(newest ? [{ key: newest, label: newest }] : []),
    { key: PRE_KEY, label: "pre-releases · own builds" },
    ...keptLines.map((l) => ({ key: `line:${l}`, label: `${l}.x` })),
    { key: OLDER_KEY, label: "older or none" },
  ];
  const groupOf = (version: string | null): string => {
    if (version === null) return OLDER_KEY;
    if (version === newest) return newest;
    if (isPrereleaseOrOwnBuild(version)) return PRE_KEY;
    const line = releaseLine(version);
    return line !== null && keptLines.includes(line) ? `line:${line}` : OLDER_KEY;
  };
  return { groups, groupOf };
}

export interface WeeklyReleaseShares {
  groups: ReleaseGroup[];
  /** Oldest first; each week's shares are of that day's nodes and sum to 1. */
  weeks: Array<{ day: string; nodes: number; shares: number[] }>;
}

const DAY_MS = 86_400_000;

/**
 * One sample a week: the newest recorded day, then the days 7, 14, … before it that the record
 * holds. A day, not an average over the week: a share of nodes is a state, and the record keeps
 * each day as it stood at its last crawl.
 */
export function weeklyReleaseShares(
  history: readonly ClientReleaseDay[],
  maxWeeks = 9,
): WeeklyReleaseShares {
  const { groups, groupOf } = releaseGroups(history);
  const byDay = new Map(history.map((d) => [d.day, d]));
  const last = history.at(-1);
  const weeks: WeeklyReleaseShares["weeks"] = [];
  if (last) {
    const lastMs = Date.parse(`${last.day}T00:00:00Z`);
    for (let k = maxWeeks - 1; k >= 0; k -= 1) {
      const day = new Date(lastMs - k * 7 * DAY_MS).toISOString().slice(0, 10);
      const d = byDay.get(day);
      if (!d || d.nodes === 0) continue;
      const counts = groups.map(() => 0);
      for (const r of d.releases) {
        const i = groups.findIndex((g) => g.key === groupOf(r.version));
        if (i >= 0) counts[i]! += r.nodes;
      }
      weeks.push({ day, nodes: d.nodes, shares: counts.map((c) => c / d.nodes) });
    }
  }
  return { groups, weeks };
}

export interface HalfwayTime {
  version: string;
  /** The first recorded day any of this client's nodes ran it. */
  firstSeen: string;
  /** The first day it ran on half of this client's nodes or more; null if it has not yet. */
  halfOn: string | null;
  /** Days from `firstSeen` to `halfOn`; null if not yet. */
  days: number | null;
}

/**
 * How quickly a release reached half of this client's nodes, for the newest `count` plain
 * releases. A release first seen on the first recorded day may have been out before the record
 * began, so its time is a lower bound, and the page says the release was already out.
 */
export function halfwayTimes(history: readonly ClientReleaseDay[], count = 2): HalfwayTime[] {
  return establishedReleases(history.map((d) => d.releases))
    .slice(0, count)
    .map((version) => {
      const seen = history.find((d) =>
        d.releases.some((r) => r.version === version && r.nodes > 0),
      );
      const half = history.find(
        (d) =>
          d.nodes > 0 && (d.releases.find((r) => r.version === version)?.nodes ?? 0) * 2 >= d.nodes,
      );
      const firstSeen = seen?.day ?? history[0]?.day ?? "";
      const halfOn = half?.day ?? null;
      return {
        version,
        firstSeen,
        halfOn,
        days:
          halfOn === null
            ? null
            : Math.round((Date.parse(halfOn) - Date.parse(firstSeen)) / DAY_MS),
      };
    });
}

/** Per-mark shares of a count row, over its own blocks; null when it holds none. */
export function markShares(c: MarkCounts): { zakura: number; zebra: number; none: number } | null {
  if (c.blocks === 0) return null;
  return { zakura: c.zakura / c.blocks, zebra: c.zebra / c.blocks, none: c.none / c.blocks };
}

/** The mark a client stamps, as a key into `MarkCounts`; null for a client that stamps none. */
export function markCountOf(c: MarkCounts, mark: CoinbaseMark | null): number | null {
  return mark === null ? null : c[mark];
}
