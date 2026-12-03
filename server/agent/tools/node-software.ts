import {
  MINING_POOLS,
  NU7,
  NU7_RELEASES,
  estimateStop,
  halfwayTimes,
  newestRelease,
  readinessHistory,
  summarizeUpgradeReadiness,
  upcomingStops,
  upgradeCountdown,
  utcDayFromSeconds,
  weeklyReleaseShares,
  zakuraStopOf,
  type BlockMarks,
  type ClientReleaseDay,
  type CountdownBucket,
  type MarkCounts,
  type MiningPoolId,
  type NetPeerSoftware,
  type NetReleases,
  type NetShare,
  type NodeSoftwareProfile,
} from "@/domain";
import { formatCount, formatSharePct } from "@/lib/format";
import { BLOCK_MARKS_PATH } from "../../block-marks";
import { asRecord } from "./json";

/**
 * The per-software pages' figures, sized for the model: who built last week's blocks by coinbase
 * mark, each client's nodes and releases, Zakura's stop heights against the tip, NU7 readiness and
 * our own node's peers. Every share arrives as text with its denominator and every estimated date
 * as a day, so the model divides nothing and works out no date. Rows are one line each, because
 * these reads travel together and pretty-printed objects would make the facet several times larger.
 *
 * Computed with the domain functions the pages use (`upgradeCountdown`, `halfwayTimes`,
 * `weeklyReleaseShares`, `summarizeUpgradeReadiness`), so a page and an answer cannot disagree.
 */

/** Rows kept from a long list; the rest are counted, never silently dropped. */
const MAX_ROWS = 12;
/** Weekly samples kept from a daily record, as the release chart draws them. */
const TREND_WEEKS = 9;

/** A percentage as the pages print it: one decimal under 10%, whole above. */
const pctText = (n: number, of: number) => {
  const pct = (100 * n) / of;
  return formatSharePct(pct, pct < 10 ? 1 : 0);
};

/** "1 node", "2 nodes". */
const nodes = (n: number) => `${formatCount(n)} ${n === 1 ? "node" : "nodes"}`;

/** "56 of 106 (53%)": both terms and the share, never a bare ratio. */
function shareText(numerator: number, denominator: number): string | null {
  return denominator <= 0
    ? null
    : `${formatCount(numerator)} of ${formatCount(denominator)} (${pctText(numerator, denominator)})`;
}

/** "Zakura 412 (41%) · Zebra 300 (30%) · no mark 288 (29%), of 1,000 blocks". */
function marksText(c: MarkCounts): string | null {
  if (c.blocks <= 0) return null;
  const part = (label: string, n: number) => `${label} ${formatCount(n)} (${pctText(n, c.blocks)})`;
  return `${part("Zakura", c.zakura)} · ${part("Zebra", c.zebra)} · ${part("no mark", c.none)}, of ${formatCount(c.blocks)} blocks`;
}

/** A pool row's name: a reviewed pool by its own name, the two other rows by what they are. */
function poolName(pool: string): string {
  if (pool === "shielded") return "shielded coinbase (no payout address to review)";
  if (pool === "unattributed") return "unattributed (no reviewed payout address)";
  return pool in MINING_POOLS ? MINING_POOLS[pool as MiningPoolId].name : pool;
}

/** Up to `MAX_ROWS` lines, and how many were left out. */
function capped<T>(rows: readonly T[], line: (row: T) => string, max = MAX_ROWS) {
  return { rows: rows.slice(0, max).map(line), omitted: Math.max(0, rows.length - max) };
}

function isBlockMarks(value: unknown): value is BlockMarks {
  const r = asRecord(value);
  return (
    r !== null &&
    typeof r.tipHeight === "number" &&
    typeof r.asOf === "number" &&
    asRecord(r.totals) !== null &&
    Array.isArray(r.pools) &&
    Array.isArray(r.weeks)
  );
}

function isProfile(value: unknown): value is NodeSoftwareProfile {
  const r = asRecord(value);
  return (
    r !== null &&
    typeof r.client === "string" &&
    typeof r.nodes === "number" &&
    typeof r.answering === "number" &&
    Array.isArray(r.releases) &&
    Array.isArray(r.history) &&
    asRecord(r.hosting) !== null &&
    Array.isArray(r.countries)
  );
}

/** Who built the last week's blocks, by coinbase mark, per pool and week by week. */
export function enrichBlockMarks(payload: unknown): unknown {
  if (!isBlockMarks(payload)) return payload;
  return {
    windowDays: payload.windowDays,
    fromHeight: payload.fromHeight,
    toHeight: payload.toHeight,
    tipHeight: payload.tipHeight,
    blockSpacingSeconds: payload.spacingSeconds,
    asOf: payload.asOf,
    marksText: marksText(payload.totals),
    pools: payload.pools.map((p) => `${poolName(p.pool)}: ${marksText(p) ?? "no blocks"}`),
    weeks: payload.weeks.map((w) => `week of ${w.weekStart}: ${marksText(w) ?? "no blocks"}`),
  };
}

/** An estimate's UTC day, or null without a measured pace or once the height is passed. */
const stopDay = (at: number | null) => (at === null ? null : utcDayFromSeconds(at));

/**
 * Zakura's stop heights against the tip, from the block-marks read beside it (the tip, the
 * measured spacing and the read's instant). Without that read there is no tip to count from, and
 * the countdown says so rather than counting from nothing.
 */
function zakuraCountdown(profile: NodeSoftwareProfile, siblings: ReadonlyMap<string, unknown>) {
  const marks = siblings.get(BLOCK_MARKS_PATH);
  if (!isBlockMarks(marks)) {
    return {
      upgradeCountdown: null,
      upgradeCountdownUnavailable:
        "the block read the countdown counts from failed, so no stop can be placed against the tip",
    };
  }
  const { tipHeight, spacingSeconds, asOf } = marks;
  const day = (h: number) => stopDay(estimateStop(h, tipHeight, spacingSeconds, asOf).at);
  const c = upgradeCountdown(profile.releases, tipHeight);
  const bucket = (b: CountdownBucket) => ({
    nodes: b.nodes,
    versions: b.versions.join(", "),
    byHeight: b.byHeight,
    blocksLeft: b.byHeight === null ? null : Math.max(0, b.byHeight - tipHeight),
    estimatedStopDay: b.byHeight === null ? null : day(b.byHeight),
  });
  return {
    upgradeCountdown: {
      tipHeight,
      blockSpacingSeconds: spacingSeconds,
      readAt: asOf,
      newestRelease:
        c.latest === null
          ? null
          : `${c.latest.version}, stops at block ${formatCount(c.latest.stopHeight)}`,
      pastStopHeight: bucket(c.stopped),
      stopBeforeNewest: bucket(c.sooner),
      stopWithNewest: bucket(c.atLatest),
      stopUnreadableNodes: c.unreadable,
      upcomingStops: upcomingStops(c, tipHeight).map(
        (s) =>
          `block ${formatCount(s.stopHeight)}: ${nodes(s.nodes)} on ${s.versions.join(", ")} · ${formatCount(s.stopHeight - tipHeight)} blocks left · estimated ${day(s.stopHeight) ?? "unknown"}`,
      ),
    },
  };
}

/** One weekly sample of the release mix, each band's share of that day's nodes. */
function releaseWeeks(history: readonly ClientReleaseDay[]): string[] {
  const { groups, weeks } = weeklyReleaseShares(history, TREND_WEEKS);
  return weeks.map(
    (w) =>
      `${w.day}, ${nodes(w.nodes)}: ${groups
        .map((g, i) => ({ label: g.label, share: w.shares[i] ?? 0 }))
        .filter((s) => s.share > 0)
        .map((s) => `${s.label} ${pctText(s.share, 1)}`)
        .join(" · ")}`,
  );
}

/** A release's stop height, or why it states none; never extrapolated. */
function stopOf(version: string | null): string {
  const stop = zakuraStopOf(version);
  return stop.kind === "height"
    ? `stops at block ${formatCount(stop.stop.stopHeight)}`
    : `no stop height (${stop.reason})`;
}

/**
 * One client's answering nodes: the share of all answering nodes, releases with their tip lag
 * (Zakura's with the height each stops at), how quickly the newest releases spread, the release
 * mix week by week, the largest hosting networks and GeoIP countries, and Zakura's countdown.
 */
export function enrichSoftwareProfile(
  payload: unknown,
  _valuation?: unknown,
  siblings: ReadonlyMap<string, unknown> = new Map(),
): unknown {
  if (!isProfile(payload)) return payload;
  const p = payload;
  const zakura = p.client === "Zakura";
  const newest = newestRelease(p.releases.map((r) => r.version));
  const onNewest = p.releases.find((r) => r.version === newest)?.nodes ?? 0;
  const recordingSince = p.history[0]?.day ?? null;
  const releases = capped(
    p.releases,
    (r) =>
      `${r.version ?? "no version"}: ${nodes(r.nodes)} · ${formatCount(r.behindTip)} behind tip${r.tipUnknown > 0 ? ` · ${formatCount(r.tipUnknown)} unknown` : ""}${zakura ? ` · ${stopOf(r.version)}` : ""}`,
  );
  const networks = capped(p.hosting.networks, (n) => `${n.org} (AS${n.asn}) ${n.nodes}`);
  const countries = capped(p.countries, (c) => `${c.country ?? "not placed"} ${c.count}`);
  return {
    client: p.client,
    windowSeconds: p.windowSeconds,
    answering: p.answering,
    nodes: p.nodes,
    shareOfAnswering: shareText(p.nodes, p.answering),
    newestRelease: newest,
    onNewestShare: shareText(onNewest, p.nodes),
    behindTipBlocks: p.behindTipBlocks,
    behindTip: p.releases.reduce((s, r) => s + r.behindTip, 0),
    tipUnknown: p.releases.reduce((s, r) => s + r.tipUnknown, 0),
    releases: releases.rows,
    releasesOmitted: releases.omitted,
    recordingSince,
    halfway: halfwayTimes(p.history).map((h) =>
      h.firstSeen === recordingSince
        ? `${h.version}: already out when recording began on ${h.firstSeen}, so how fast it spread is not known`
        : `${h.version}: first seen ${h.firstSeen}; ${h.days === null ? "not yet on half of the nodes" : `on half of the nodes in ${h.days} days (${h.halfOn})`}`,
    ),
    releaseWeeks: releaseWeeks(p.history),
    hosting: {
      minNodes: p.hosting.minNodes,
      networks: networks.rows.join(" · "),
      networksOmitted: networks.omitted,
      other: p.hosting.other,
      otherNetworks: p.hosting.otherNetworks,
      unknown: p.hosting.unknown,
    },
    countries: countries.rows.join(" · "),
    countriesOmitted: countries.omitted,
    ...(zakura ? zakuraCountdown(p, siblings) : {}),
    asOf: p.asOf,
  };
}

/** The client a software read must answer for, echoed by the route. */
export function verifySoftwareClient(asked: string) {
  return (payload: unknown): string | null => {
    const client = asRecord(payload)?.client;
    return client === asked
      ? null
      : `the software read answered for ${typeof client === "string" ? client : "no client"}, not ${asked}, so these figures would describe the wrong software`;
  };
}

function isReleases(value: unknown): value is NetReleases {
  const r = asRecord(value);
  return r !== null && Array.isArray(r.groups) && Array.isArray(r.history);
}

const of = (s: NetShare) => shareText(s.numerator, s.denominator);

/**
 * NU7 readiness, as the upgrade tab draws it: today's verdict over the answering nodes, by client
 * and by release, and the same verdict once a week since recording began. Computed here from the
 * committed release table, never sent by the API, so the answer and the page share one rule.
 */
export function enrichNodeReleases(payload: unknown): unknown {
  if (!isReleases(payload)) return payload;
  const s = summarizeUpgradeReadiness(payload.groups, NU7, "mainnet", NU7_RELEASES);
  const history = readinessHistory(payload.history, NU7, "mainnet", NU7_RELEASES);
  const weekly = history.filter((_, i) => (history.length - 1 - i) % 7 === 0).slice(-TREND_WEEKS);
  const releases = capped(
    [...s.releases].sort((a, b) => b.nodes - a.nodes),
    (r) =>
      `${r.client} ${r.version ?? "no version"} (protocol ${r.protocolVersion ?? "undeclared"}): ${nodes(r.nodes)}, ${r.state}, ${formatCount(r.behindTip)} behind tip`,
    MAX_ROWS * 2,
  );
  return {
    upgrade: NU7.name,
    zip: NU7.zip,
    activationHeight: NU7.activationHeight.mainnet,
    minProtocolVersion: NU7.minProtocolVersion.mainnet,
    releasesThatCarryTheHeight: NU7_RELEASES.filter((r) => r.network === "mainnet")
      .map((r) => `${r.client} ${r.firstVersion} and later`)
      .join("; "),
    windowSeconds: payload.windowSeconds,
    answering: s.answering,
    ready: of(s.ready),
    declaresOnly: of(s.declares),
    older: of(s.older),
    undeclared: of(s.undeclared),
    behindTipBlocks: payload.behindTipBlocks,
    behindTip: shareText(s.behindTip.numerator, s.tipKnown),
    clients: s.clients.map(
      (c) =>
        `${c.client}: ${nodes(c.nodes)} · ready ${c.ready} · declares only ${c.declares} · older ${c.older} · undeclared ${c.undeclared}`,
    ),
    releases: releases.rows,
    releasesOmitted: releases.omitted,
    recordingSince: payload.history[0]?.day ?? null,
    weekly: weekly.map(
      (d) =>
        `${d.day}: ready ${d.ready} · declares only ${d.declares} · older ${d.older} · undeclared ${d.undeclared} of ${d.answering} answering; ${d.behindTip} of ${d.tipKnown} behind tip`,
    ),
    asOf: payload.asOf,
  };
}

function isPeerSoftware(value: unknown): value is NetPeerSoftware {
  const r = asRecord(value);
  return r !== null && typeof r.count === "number" && Array.isArray(r.releases);
}

/** Our node's peers by the software they reported, one line. */
export function enrichPeerSoftware(payload: unknown): unknown {
  if (!isPeerSoftware(payload)) return payload;
  const rows = capped(
    payload.releases,
    (r) => `${r.client} ${r.version ?? "no version"} ${r.count}`,
    MAX_ROWS * 2,
  );
  return {
    basis: payload.basis,
    peers: payload.count,
    reported: payload.reported,
    releases: rows.rows.join(" · "),
    releasesOmitted: rows.omitted,
    asOf: payload.asOf,
  };
}
