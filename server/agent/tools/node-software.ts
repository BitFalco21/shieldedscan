import {
  MINING_POOLS,
  CURRENT_UPGRADE,
  CURRENT_UPGRADE_RELEASES,
  estimateStop,
  halfwayTimes,
  isNewestSeen,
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
  type ReadinessDay,
} from "@/domain";
import { formatCount, formatSharePct } from "@/lib/format";
import { printableOnly } from "@/lib/printable";
import { BLOCK_MARKS_PATH } from "../../block-marks";
import { CLIENT_SHAPE, PEER_OTHER_CLIENT, VERSION_SHAPE } from "../../p2p/user-agent";
import { asRecord } from "./json";

/**
 * The upgrade the readiness read is judged against: the one the upgrade tab draws (`CURRENT_UPGRADE`), so an
 * answer and the page share one rule and one release table.
 */
const UPGRADE = CURRENT_UPGRADE;
const UPGRADE_RELEASES = CURRENT_UPGRADE_RELEASES;

/**
 * The per-software pages' figures, sized for the model: who built last week's blocks by coinbase
 * mark, each client's nodes and releases, Zakura's stop heights against the tip, upgrade readiness and
 * our own node's peers. Shares arrive as text with both terms, and estimated stops as a day and a
 * number of days after the read, as the pages print them. Rows are one line each, because these
 * reads travel together and pretty-printed objects would make the facet several times larger.
 *
 * Computed with the domain functions the pages use (`upgradeCountdown`, `halfwayTimes`,
 * `weeklyReleaseShares`, `summarizeUpgradeReadiness`), so a page and an answer cannot disagree.
 */

/** Rows kept from a long list; the rest are counted, never silently dropped. */
const MAX_ROWS = 12;
/** Weekly samples kept from a daily record, as the release chart draws them. */
const TREND_WEEKS = 9;
const DAY = 86_400;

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

/**
 * A client and a version as the peers route publishes them. Both are what a node chose to say in
 * its handshake, so they pass the same shapes before reaching the model: a name that is not a name
 * is counted under "Other", a version that is not a release under "unpublished version".
 */
const clientName = (client: string) => (CLIENT_SHAPE.test(client) ? client : PEER_OTHER_CLIENT);
const versionName = (version: string | null) =>
  version === null ? "no version" : VERSION_SHAPE.test(version) ? version : "unpublished version";
/** A hosting network's or country's name: GeoIP's text, printable and bounded. */
const placeName = (name: string) => printableOnly(name).slice(0, 48);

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

/** Up to `max` lines, and how many were left out. */
function capped<T>(rows: readonly T[], line: (row: T) => string, max = MAX_ROWS) {
  return { rows: rows.slice(0, max).map(line), omitted: Math.max(0, rows.length - max) };
}

/**
 * Rows that read the same once their names are shaped, summed into one, largest first: two
 * hostile versions both shown as "unpublished version" would otherwise be two rows of one name.
 */
function merged<T>(
  rows: readonly T[],
  key: (row: T) => string,
  add: (a: T, b: T) => T,
  size: (row: T) => number,
): T[] {
  const byKey = new Map<string, T>();
  for (const r of rows) {
    const k = key(r);
    const seen = byKey.get(k);
    byKey.set(k, seen === undefined ? r : add(seen, r));
  }
  return [...byKey.values()].sort((a, b) => size(b) - size(a));
}

/** Why a payload that is not the shape its route publishes is refused, never passed through. */
export const NOT_SHAPED = (what: string) =>
  `the ${what} read did not answer in the shape this explorer publishes, so none of it is stated`;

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

/** A block-marks read that is not its route's shape is an outage, never a payload to quote. */
export const verifyBlockMarks = (payload: unknown): string | null =>
  isBlockMarks(payload) ? null : NOT_SHAPED("block marks");

/** Who built the last week's blocks, by coinbase mark, per pool and week by week. */
export function enrichBlockMarks(payload: unknown): unknown {
  if (!isBlockMarks(payload)) return { unavailable: NOT_SHAPED("block marks") };
  return {
    windowDays: payload.windowDays,
    fromHeight: payload.fromHeight,
    toHeight: payload.toHeight,
    tipHeight: payload.tipHeight,
    blockSpacingSeconds: payload.spacingSeconds,
    asOf: payload.asOf,
    marksText: marksText(payload.totals),
    pools: payload.pools.map((p) => `${poolName(p.pool)}: ${marksText(p) ?? "no blocks"}`),
    weeks: payload.weeks.map(
      (w) => `complete week of ${w.weekStart}: ${marksText(w) ?? "no blocks"}`,
    ),
  };
}

/** "~4 days after the read", as the countdown prints it; null without an estimate. */
function daysAfterRead(at: number | null, asOf: number): string | null {
  if (at === null) return null;
  const days = (at - asOf) / DAY;
  if (days < 1) return "under a day after the read";
  const n = Math.round(days);
  return `~${n} ${n === 1 ? "day" : "days"} after the read`;
}

/**
 * Zakura's stop heights against the tip, from the block-marks read beside it (the tip, the
 * measured spacing and the read's instant). Without that read there is no tip to count from, and
 * the countdown says so rather than counting from nothing.
 *
 * The buckets are named by stop height, never by "the newest release": a release out before its
 * stop height reaches `ZAKURA_STOP_HEIGHTS` is the newest release and has no known stop, so the
 * latest KNOWN stop is what the buckets are measured against.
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
  const at = (h: number) => estimateStop(h, tipHeight, spacingSeconds, asOf).at;
  const c = upgradeCountdown(profile.releases, tipHeight);
  const bucket = (b: CountdownBucket) => {
    const when = b.byHeight === null ? null : at(b.byHeight);
    return {
      nodes: b.nodes,
      versions: b.versions.map(versionName).join(", "),
      byHeight: b.byHeight,
      blocksLeft: b.byHeight === null ? null : Math.max(0, b.byHeight - tipHeight),
      estimatedStopDay: when === null ? null : utcDayFromSeconds(when),
      estimatedStopIn: daysAfterRead(when, asOf),
    };
  };
  return {
    upgradeCountdown: {
      tipHeight,
      blockSpacingSeconds: spacingSeconds,
      readAt: asOf,
      latestKnownStop:
        c.latest === null
          ? null
          : `${versionName(c.latest.version)}, the newest plain release nodes run with a known stop, stops at block ${formatCount(c.latest.stopHeight)}`,
      pastStopHeight: bucket(c.stopped),
      stopBeforeLatestKnownStop: bucket(c.sooner),
      stopAtLatestKnownStop: bucket(c.atLatest),
      stopUnreadableNodes: c.unreadable,
      upcomingStops: upcomingStops(c, tipHeight).map((s) => {
        const when = at(s.stopHeight);
        return `block ${formatCount(s.stopHeight)}: ${nodes(s.nodes)} on ${s.versions.map(versionName).join(", ")} · ${formatCount(s.stopHeight - tipHeight)} blocks left · estimated ${when === null ? "unknown" : `${utcDayFromSeconds(when)} (${daysAfterRead(when, asOf)})`}`;
      }),
    },
  };
}

/** A band's label: the fixed bands as written, the newest-release band through the version shape. */
const bandLabel = (g: { key: string; label: string }) =>
  g.key === "pre" || g.key === "older" || g.key.startsWith("line:")
    ? g.label
    : versionName(g.label);

/** One weekly sample of the release mix, each band's share of that day's nodes. */
function releaseWeeks(history: readonly ClientReleaseDay[]): string[] {
  const { groups, weeks } = weeklyReleaseShares(history, TREND_WEEKS);
  return weeks.map(
    (w) =>
      `${w.day}, ${nodes(w.nodes)}: ${groups
        .map((g, i) => ({ label: bandLabel(g), share: w.shares[i] ?? 0 }))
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
 * mix week by week, the largest hosting networks and GeoIP countries with their shares of this
 * client's nodes, and Zakura's countdown.
 */
export function enrichSoftwareProfile(
  payload: unknown,
  _valuation?: unknown,
  siblings: ReadonlyMap<string, unknown> = new Map(),
): unknown {
  // `verifySoftwareProfile` refuses this shape before any enrich runs; kept for direct callers.
  if (!isProfile(payload)) return { unavailable: NOT_SHAPED("software") };
  const p = payload;
  const zakura = p.client === "Zakura";
  // Only a version in a release's shape can be the newest: free text a node sent is not a release.
  const newest = newestRelease(
    p.releases.filter((r) => r.version !== null && VERSION_SHAPE.test(r.version)),
  );
  const onNewest = newest === null ? 0 : (p.releases.find((r) => r.version === newest)?.nodes ?? 0);
  const recordingSince = p.history[0]?.day ?? null;
  const shaped = merged(
    p.releases,
    (r) => versionName(r.version),
    (a, b) => ({
      ...a,
      nodes: a.nodes + b.nodes,
      behindTip: a.behindTip + b.behindTip,
      tipUnknown: a.tipUnknown + b.tipUnknown,
    }),
    (r) => r.nodes,
  );
  const releases = capped(
    shaped,
    (r) =>
      `${versionName(r.version)}: ${nodes(r.nodes)} · ${formatCount(r.behindTip)} behind tip${r.tipUnknown > 0 ? ` · ${formatCount(r.tipUnknown)} unknown` : ""}${zakura ? ` · ${versionName(r.version) === "unpublished version" ? "no stop height (not a release's version)" : stopOf(r.version)}` : ""}`,
  );
  const networks = capped(
    p.hosting.networks,
    (n) => `${placeName(n.org)} (AS${n.asn}) ${shareText(n.nodes, p.nodes)}`,
  );
  const countries = capped(
    p.countries,
    (c) =>
      `${c.country === null ? "not placed" : placeName(c.country)} ${shareText(c.count, p.nodes)}`,
  );
  return {
    basis: p.basis,
    client: clientName(p.client),
    windowSeconds: p.windowSeconds,
    answering: p.answering,
    nodes: p.nodes,
    shareOfAnswering: shareText(p.nodes, p.answering),
    newestRelease: newest === null ? null : versionName(newest),
    ...(newest !== null && !isNewestSeen(p.releases, newest)
      ? { newestReleaseMeans: "the newest release on three nodes or more; fewer run a newer one" }
      : {}),
    // No newest release, no share: a "no version" row is not a release anyone is on.
    onNewestShare: newest === null ? null : shareText(onNewest, p.nodes),
    behindTipBlocks: p.behindTipBlocks,
    behindTip: p.releases.reduce((s, r) => s + r.behindTip, 0),
    tipUnknown: p.releases.reduce((s, r) => s + r.tipUnknown, 0),
    releases: releases.rows,
    releasesOmitted: releases.omitted,
    recordingSince,
    halfway: halfwayTimes(p.history).map((h) =>
      h.firstSeen === recordingSince
        ? `${versionName(h.version)}: already out when recording began on ${h.firstSeen}, so how fast it spread is not known`
        : `${versionName(h.version)}: first seen ${h.firstSeen}; ${h.days === null ? "not yet on half of the nodes" : `on half of the nodes in ${h.days} days (${h.halfOn})`}`,
    ),
    releaseWeeks: releaseWeeks(p.history),
    hosting: {
      minNodes: p.hosting.minNodes,
      networks: networks.rows.join(" · "),
      networksOmitted: networks.omitted,
      other: shareText(p.hosting.other, p.nodes),
      otherNetworks: p.hosting.otherNetworks,
      unknown: shareText(p.hosting.unknown, p.nodes),
    },
    countries: countries.rows.join(" · "),
    countriesOmitted: countries.omitted,
    ...(zakura ? zakuraCountdown(p, siblings) : {}),
    asOf: p.asOf,
  };
}

/**
 * The client a software read must answer for, echoed by the route, and a crawl record that holds
 * any answering node at all. A profile with nothing answering is the crawler not reporting, never
 * a measured count of zero, so it becomes the same unavailable block an outage does.
 */
export function verifySoftwareProfile(asked: string) {
  return (payload: unknown): string | null => {
    if (!isProfile(payload)) return NOT_SHAPED("software");
    const r = asRecord(payload);
    const client = r?.client;
    if (client !== asked) {
      return `the software read answered for ${typeof client === "string" ? clientName(client) : "no client"}, not ${asked}, so these figures would describe the wrong software`;
    }
    return r?.answering === 0 ? CRAWL_EMPTY : null;
  };
}

const CRAWL_EMPTY =
  "the crawl record holds no answering node at all, which means the crawler has not reported, not that no node runs this software";

function isReleases(value: unknown): value is NetReleases {
  const r = asRecord(value);
  return r !== null && Array.isArray(r.groups) && Array.isArray(r.history);
}

/** The readiness read must be its route's shape and hold an answering node, as a profile must. */
export function verifyNodeReleases(payload: unknown): string | null {
  if (!isReleases(payload)) return NOT_SHAPED(`${UPGRADE.name} readiness`);
  return payload.answering === 0 ? CRAWL_EMPTY : null;
}

const of = (s: NetShare) => shareText(s.numerator, s.denominator);

/**
 * One recorded day a week, by DATE: the newest day, then the days 7, 14, … before it that the
 * record holds, as the release chart samples. A missing day is skipped, never filled by a
 * neighbour.
 */
function weeklyByDate(history: readonly ReadinessDay[]) {
  const byDay = new Map(history.map((d) => [d.day, d]));
  const last = history.at(-1);
  const samples: ReadinessDay[] = [];
  if (last !== undefined) {
    const lastMs = Date.parse(`${last.day}T00:00:00Z`);
    const firstMs = Date.parse(`${history[0]!.day}T00:00:00Z`);
    for (let ms = lastMs; ms >= firstMs; ms -= 7 * DAY * 1000) {
      const d = byDay.get(new Date(ms).toISOString().slice(0, 10));
      if (d !== undefined) samples.unshift(d);
    }
  }
  return { kept: samples.slice(-TREND_WEEKS), omitted: Math.max(0, samples.length - TREND_WEEKS) };
}

/**
 * Upgrade readiness, as the upgrade tab draws it: today's verdict over the answering nodes, by client
 * and by release, and the same verdict once a week since recording began. Computed here from the
 * committed release table, never sent by the API, so the answer and the page share one rule.
 *
 * Whether the upgrade has activated is stated outright, from the tip the readiness read measured its lags
 * against (or the block read's, from an API older than that field): after activation the question
 * is not whether nodes are "ready" for an upgrade already live. With no tip at all the verdict
 * fields are withheld, so a count of "not ready" nodes can never stand in for an upgrade that may
 * already have happened. The release table only lists releases whose notes this explorer read,
 * each with the day it was read.
 */
export function enrichNodeReleases(
  payload: unknown,
  _valuation?: unknown,
  siblings: ReadonlyMap<string, unknown> = new Map(),
): unknown {
  if (!isReleases(payload)) return { unavailable: NOT_SHAPED(`${UPGRADE.name} readiness`) };
  const s = summarizeUpgradeReadiness(payload.groups, UPGRADE, "mainnet", UPGRADE_RELEASES);
  const weekly = weeklyByDate(
    readinessHistory(payload.history, UPGRADE, "mainnet", UPGRADE_RELEASES),
  );
  const height = UPGRADE.activationHeight.mainnet;
  const marks = siblings.get(BLOCK_MARKS_PATH);
  const tip =
    typeof payload.tipHeight === "number"
      ? payload.tipHeight
      : isBlockMarks(marks)
        ? marks.tipHeight
        : null;
  const activated = height === null || tip === null ? null : tip >= height;
  const releaseRows = merged(
    s.releases,
    (r) =>
      `${clientName(r.client)} ${versionName(r.version)} ${r.protocolVersion ?? "undeclared"} ${r.state}`,
    (a, b) => ({
      ...a,
      nodes: a.nodes + b.nodes,
      behindTip: a.behindTip + b.behindTip,
      tipUnknown: a.tipUnknown + b.tipUnknown,
    }),
    (r) => r.nodes,
  );
  const releases = capped(
    releaseRows,
    (r) =>
      `${clientName(r.client)} ${versionName(r.version)} (protocol ${r.protocolVersion ?? "undeclared"}): ${nodes(r.nodes)}${activated === null ? "" : `, ${r.state === "declares" ? "declares only" : r.state}`}, ${formatCount(r.behindTip)} behind tip${r.tipUnknown > 0 ? ` · ${formatCount(r.tipUnknown)} unknown` : ""}`,
    MAX_ROWS * 2,
  );
  const clientRows = merged(
    s.clients,
    (c) => clientName(c.client),
    (a, b) => ({
      ...a,
      nodes: a.nodes + b.nodes,
      ready: a.ready + b.ready,
      declares: a.declares + b.declares,
      older: a.older + b.older,
      undeclared: a.undeclared + b.undeclared,
    }),
    (c) => c.nodes,
  );
  const clients = capped(clientRows, (c) =>
    activated === null
      ? `${clientName(c.client)}: ${nodes(c.nodes)}`
      : `${clientName(c.client)}: ${nodes(c.nodes)} · ready ${c.ready} · declares only ${c.declares} · older ${c.older} · undeclared ${c.undeclared}`,
  );
  const verdict =
    activated === null
      ? {
          readinessWithheld: `no tip could be read, so whether ${UPGRADE.name} has already activated is not known; the ready, declares-only, older and undeclared counts are withheld rather than read as nodes that could still miss it`,
        }
      : {
          ready: of(s.ready),
          declaresOnly: of(s.declares),
          older: of(s.older),
          undeclared: of(s.undeclared),
        };
  return {
    basis: payload.basis,
    upgrade: UPGRADE.name,
    zip: UPGRADE.zip,
    activationHeight: height,
    activatedOnMainnet: activated,
    activation:
      activated === null
        ? `${UPGRADE.name}'s mainnet activation height is block ${formatCount(height ?? 0)}; whether the chain has passed it could not be read here, because no tip was readable.`
        : activated
          ? `${UPGRADE.name}'s mainnet activation height is block ${formatCount(height!)}, and the chain passed it: our tip is ${formatCount(tip!)}. ${UPGRADE.name} is ACTIVE. The readiness counts describe which software versions nodes run, not whether ${UPGRADE.name} can still be missed; nodes following the chain are on ${UPGRADE.name} rules.`
          : `${UPGRADE.name}'s mainnet activation height is block ${formatCount(height!)}, ${formatCount(height! - tip!)} blocks after our tip of ${formatCount(tip!)}: it has not activated yet.`,
    minProtocolVersion: UPGRADE.minProtocolVersion.mainnet,
    releasesThatCarryTheHeight: UPGRADE_RELEASES.filter((r) => r.network === "mainnet")
      .map(
        (r) => `${r.client} ${r.firstVersion} and later (its release notes, read ${r.verifiedOn})`,
      )
      .join("; "),
    windowSeconds: payload.windowSeconds,
    answering: s.answering,
    ...verdict,
    behindTipBlocks: payload.behindTipBlocks,
    behindTip: shareText(s.behindTip.numerator, s.tipKnown),
    clients: clients.rows,
    clientsOmitted: clients.omitted,
    releases: releases.rows,
    releasesOmitted: releases.omitted,
    recordingSince: payload.history[0]?.day ?? null,
    weekly:
      activated === null
        ? []
        : weekly.kept.map(
            (d) =>
              `${d.day}: ready ${d.ready} · declares only ${d.declares} · older ${d.older} · undeclared ${d.undeclared}, of ${d.answering} answering; ${d.behindTip} of ${d.tipKnown} with a known lag behind tip`,
          ),
    weeklyOmitted: activated === null ? 0 : weekly.omitted,
    asOf: payload.asOf,
  };
}

function isPeerSoftware(value: unknown): value is NetPeerSoftware {
  const r = asRecord(value);
  return r !== null && typeof r.count === "number" && Array.isArray(r.releases);
}

/** A peer-software read that is not its route's shape is refused, never passed through. */
export const verifyPeerSoftware = (payload: unknown): string | null =>
  isPeerSoftware(payload) ? null : NOT_SHAPED("peer software");

/** Our node's peers by the software they reported: per client with its share, and per release. */
export function enrichPeerSoftware(payload: unknown): unknown {
  if (!isPeerSoftware(payload)) return { unavailable: NOT_SHAPED("peer software") };
  const byClient = new Map<string, number>();
  for (const r of payload.releases) {
    const c = clientName(r.client);
    byClient.set(c, (byClient.get(c) ?? 0) + r.count);
  }
  const clients = capped(
    [...byClient.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    ([c, n]) => `${c} ${shareText(n, payload.reported)}`,
  );
  const rows = capped(
    merged(
      payload.releases,
      (r) => `${clientName(r.client)} ${versionName(r.version)}`,
      (a, b) => ({ ...a, count: a.count + b.count }),
      (r) => r.count,
    ),
    (r) => `${clientName(r.client)} ${versionName(r.version)} ${r.count}`,
    MAX_ROWS * 2,
  );
  return {
    basis: payload.basis,
    peers: payload.count,
    reported: payload.reported,
    byClient: clients.rows.join(" · "),
    byClientOmitted: clients.omitted,
    releases: rows.rows.join(" · "),
    releasesOmitted: rows.omitted,
    asOf: payload.asOf,
  };
}
