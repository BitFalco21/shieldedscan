import type { NetClient, NetReleaseDay } from "./netmap";

/**
 * The answering nodes over time: which software they ran, by release line, which networks hosted
 * them, and which countries GeoIP places them in. All three come from the crawler's daily record,
 * each day as it stood at its last crawl, over the same 24-hour answering window every other node
 * figure uses.
 *
 * Hosting is by autonomous system, GeoIP's claim about an address, never clustered into
 * companies. A network or a country holding fewer than three nodes on a day is folded into
 * `other` that day, so no published row points at one or two machines, and each day is folded on
 * its own, so a published day never changes.
 */

/** Code-unit order: a tie-break every runtime agrees on, unlike a locale's collation. */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Below this many nodes on a day, a hosting network is folded into `other`, never named. */
export const HOSTING_MIN_NODES = 3;

/** A node's software release line: `major.minor`, or null when no version was declared. */
export function releaseLine(version: string | null): string | null {
  if (version === null) return null;
  const m = /^(\d+)\.(\d+)/.exec(version);
  return m ? `${m[1]}.${m[2]}` : null;
}

export interface NodeSoftwareGroup {
  client: NetClient;
  /** `major.minor`; null when the node declared no parseable version. */
  line: string | null;
  nodes: number;
}

export interface NodeSoftwareDay {
  /** `YYYY-MM-DD`, UTC. */
  day: string;
  answering: number;
  /** Largest first, then client and line; they sum to `answering`. */
  groups: NodeSoftwareGroup[];
}

/** The release record by client and release line: protocol versions and patch releases merged. */
export function softwareHistory(history: readonly NetReleaseDay[]): NodeSoftwareDay[] {
  return history.map((d) => {
    const merged = new Map<string, NodeSoftwareGroup>();
    for (const g of d.groups) {
      const line = releaseLine(g.version);
      const key = JSON.stringify([g.client, line]);
      const m = merged.get(key) ?? { client: g.client, line, nodes: 0 };
      m.nodes += g.nodes;
      merged.set(key, m);
    }
    const groups = [...merged.values()].sort(
      (a, b) =>
        b.nodes - a.nodes || byText(a.client, b.client) || byText(a.line ?? "", b.line ?? ""),
    );
    return { day: d.day, answering: groups.reduce((s, g) => s + g.nodes, 0), groups };
  });
}

/** The label a software group is drawn and published under: "Zebra 6.4", "zcashd". */
export function softwareLabel(g: Pick<NodeSoftwareGroup, "client" | "line">): string {
  return g.line === null ? g.client : `${g.client} ${g.line}`;
}

/** One hosting network that day: an autonomous system and GeoIP's name for it. */
export interface NodeHostingNetwork {
  asn: number;
  org: string;
  nodes: number;
}

export interface NodeHostingDay {
  day: string;
  answering: number;
  /** Networks with at least `HOSTING_MIN_NODES` nodes that day, largest first. */
  networks: NodeHostingNetwork[];
  /** Nodes on networks folded for having fewer than `HOSTING_MIN_NODES` that day. */
  other: number;
  /** How many networks `other` folds. */
  otherNetworks: number;
  /** Nodes with no network found: a Tor node, or an address not yet enriched. */
  unknown: number;
}

export interface NodeHosting {
  basis: "floor";
  windowSeconds: number;
  minNodes: number;
  /** The first recorded day; null until the crawler has written one. */
  recordingSince: string | null;
  /** Oldest first. */
  days: NodeHostingDay[];
  asOf: number;
}

/** One stored row of the crawler's hosting record; asn 0 and org '' mean no network found. */
export interface HostingRecordRow {
  day: string;
  asn: number;
  org: string;
  nodes: number;
}

/** One day of a record split at a minimum: the groups at or over it, the rest, the unattributed. */
interface SplitDay<R> {
  day: string;
  answering: number;
  named: R[];
  small: R[];
  unattributed: number;
}

/**
 * A record's rows by day, oldest first, each day split on its own: a group under `minNodes` that
 * day is small that day, whatever it holds on another, so a published day never changes later.
 */
function splitByDay<R extends { day: string; nodes: number }>(
  rows: readonly R[],
  unattributed: (r: R) => boolean,
  minNodes: number,
): SplitDay<R>[] {
  const byDay = new Map<string, R[]>();
  for (const r of rows) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);
  const sum = (list: readonly R[]) => list.reduce((s, r) => s + r.nodes, 0);
  return [...byDay.entries()]
    .sort(([a], [b]) => byText(a, b))
    .map(([day, list]) => {
      const known = list.filter((r) => !unattributed(r));
      return {
        day,
        answering: sum(list),
        named: known.filter((r) => r.nodes >= minNodes),
        small: known.filter((r) => r.nodes < minNodes),
        unattributed: sum(list.filter(unattributed)),
      };
    });
}

/** The hosting record, folded day by day so no network under the minimum is ever named. */
export function foldHosting(rows: readonly HostingRecordRow[]): NodeHostingDay[] {
  return splitByDay(rows, (r) => r.asn === 0, HOSTING_MIN_NODES).map((d) => ({
    day: d.day,
    answering: d.answering,
    networks: d.named
      .map((r) => ({ asn: r.asn, org: r.org === "" ? `AS${r.asn}` : r.org, nodes: r.nodes }))
      .sort((a, b) => b.nodes - a.nodes || byText(a.org, b.org) || a.asn - b.asn),
    other: d.small.reduce((s, r) => s + r.nodes, 0),
    otherNetworks: d.small.length,
    unknown: d.unattributed,
  }));
}

/** The fold key for groups outside a chart's named bands. */
export const NODE_OTHER_KEY = "other";
/** Hosting's band for nodes with no network found. */
export const NODE_UNKNOWN_NETWORK_KEY = "unknown";

/** Days as stacked bands of node counts: named bands first, largest first, then the folds. */
export interface NodeBands {
  keys: string[];
  labels: string[];
  days: string[];
  answering: number[];
  /** `nodes[k][d]`: band `k` on day `d`. Every day's bands sum to its `answering`. */
  nodes: number[][];
}

/** The software record as bands: the `top` client release lines by node-days, the rest folded. */
export function softwareBands(days: readonly NodeSoftwareDay[], top: number): NodeBands {
  const keyOf = (g: NodeSoftwareGroup) => JSON.stringify([g.client, g.line]);
  const total = new Map<string, { label: string; nodes: number }>();
  for (const d of days) {
    for (const g of d.groups) {
      const t = total.get(keyOf(g)) ?? { label: softwareLabel(g), nodes: 0 };
      t.nodes += g.nodes;
      total.set(keyOf(g), t);
    }
  }
  const named = [...total.entries()]
    .sort(([ka, a], [kb, b]) => b.nodes - a.nodes || byText(ka, kb))
    .slice(0, top);
  const index = new Map(named.map(([k], i) => [k, i]));
  const nodes = [...named.map(() => days.map(() => 0)), days.map(() => 0)];
  days.forEach((d, j) => {
    for (const g of d.groups) nodes[index.get(keyOf(g)) ?? named.length]![j]! += g.nodes;
  });
  const folded = nodes[named.length]!.some((n) => n > 0);
  return {
    keys: [...named.map(([k]) => k), ...(folded ? [NODE_OTHER_KEY] : [])],
    labels: [...named.map(([, t]) => t.label), ...(folded ? ["other releases"] : [])],
    days: days.map((d) => d.day),
    answering: days.map((d) => d.answering),
    nodes: folded ? nodes : nodes.slice(0, named.length),
  };
}

/** How a record's days name their groups, for `foldedBands`. */
interface BandSpec<D, G> {
  named: (d: D) => readonly G[];
  key: (g: G) => string;
  label: (g: G) => string;
  /** The tie-break between two groups with as many node-days. */
  tie: (a: G, b: G) => number;
  other: (d: D) => number;
  unattributed: (d: D) => number;
  otherLabel: string;
  unattributedKey: string;
  unattributedLabel: string;
}

/**
 * A folded record as bands: the `top` groups by node-days over `days`, a stable set so a group
 * keeps its band; then every other node (groups outside the top, and those folded that day for
 * being under the minimum); then the unattributed.
 */
function foldedBands<D extends { day: string; answering: number }, G extends { nodes: number }>(
  days: readonly D[],
  top: number,
  spec: BandSpec<D, G>,
): NodeBands {
  const total = new Map<string, { group: G; nodes: number }>();
  for (const d of days) {
    for (const g of spec.named(d)) {
      const k = spec.key(g);
      // The newest day's group, so a renamed network is drawn under its current name.
      total.set(k, { group: g, nodes: (total.get(k)?.nodes ?? 0) + g.nodes });
    }
  }
  const named = [...total.values()]
    .sort((a, b) => b.nodes - a.nodes || spec.tie(a.group, b.group))
    .slice(0, top)
    .map((t) => t.group);
  const index = new Map(named.map((g, i) => [spec.key(g), i]));
  const nodes = named.map(() => days.map(() => 0));
  const other = days.map((d) => spec.other(d));
  const unattributed = days.map((d) => spec.unattributed(d));
  days.forEach((d, j) => {
    for (const g of spec.named(d)) {
      const i = index.get(spec.key(g));
      if (i === undefined) other[j]! += g.nodes;
      else nodes[i]![j] = g.nodes;
    }
  });
  const keep = (series: number[]) => series.some((n) => n > 0);
  return {
    keys: [
      ...named.map(spec.key),
      ...(keep(other) ? [NODE_OTHER_KEY] : []),
      ...(keep(unattributed) ? [spec.unattributedKey] : []),
    ],
    labels: [
      ...named.map(spec.label),
      ...(keep(other) ? [spec.otherLabel] : []),
      ...(keep(unattributed) ? [spec.unattributedLabel] : []),
    ],
    days: days.map((d) => d.day),
    answering: days.map((d) => d.answering),
    nodes: [
      ...nodes,
      ...(keep(other) ? [other] : []),
      ...(keep(unattributed) ? [unattributed] : []),
    ],
  };
}

/** The hosting record as bands, the networks with no network found last. */
export function hostingBands(days: readonly NodeHostingDay[], top: number): NodeBands {
  return foldedBands(days, top, {
    named: (d) => d.networks,
    key: (n) => `as${n.asn}`,
    label: (n) => n.org,
    tie: (a, b) => a.asn - b.asn,
    other: (d) => d.other,
    unattributed: (d) => d.unknown,
    otherLabel: "other networks",
    unattributedKey: NODE_UNKNOWN_NETWORK_KEY,
    unattributedLabel: "no network found",
  });
}

/**
 * Below this many nodes on a day, a country is folded into `other` that day, never named: the
 * hosting rule and its reason, since a country holding one node points at that machine. Each day
 * is folded on its own, so a published day never changes when another is recorded.
 */
export const COUNTRY_MIN_NODES = 3;

/** One stored row of the crawler's country record; a null country is an unplaced node. */
export interface CountryRecordRow {
  day: string;
  country: string | null;
  nodes: number;
}

export interface NodeCountryCount {
  /** The country as GeoIP names it. */
  country: string;
  nodes: number;
}

export interface NodeCountryDay {
  day: string;
  answering: number;
  /** Countries with at least `COUNTRY_MIN_NODES` nodes that day, largest first. */
  countries: NodeCountryCount[];
  /** Nodes in countries folded for having fewer than `COUNTRY_MIN_NODES` that day. */
  other: number;
  /** How many countries `other` folds. */
  otherCountries: number;
  /** Nodes GeoIP places in no country: a Tor node, or an address not yet enriched. */
  unplaced: number;
}

export interface NodeCountries {
  basis: "floor";
  windowSeconds: number;
  minNodes: number;
  /** The first recorded day; null until the crawler has written one. */
  recordingSince: string | null;
  /** Oldest first. */
  days: NodeCountryDay[];
  asOf: number;
}

/** The country record, folded day by day so no country under the minimum is ever named. */
export function foldCountries(rows: readonly CountryRecordRow[]): NodeCountryDay[] {
  return splitByDay(rows, (r) => r.country === null, COUNTRY_MIN_NODES).map((d) => ({
    day: d.day,
    answering: d.answering,
    countries: d.named
      .map((r) => ({ country: r.country ?? "", nodes: r.nodes }))
      .sort((a, b) => b.nodes - a.nodes || byText(a.country, b.country)),
    other: d.small.reduce((s, r) => s + r.nodes, 0),
    otherCountries: d.small.length,
    unplaced: d.unattributed,
  }));
}

/** The country record's band for nodes GeoIP places in no country. */
export const NODE_UNPLACED_KEY = "unplaced";

/** The country record as bands, the unplaced last. */
export function countryBands(days: readonly NodeCountryDay[], top: number): NodeBands {
  return foldedBands(days, top, {
    named: (d) => d.countries,
    key: (c) => `country:${c.country}`,
    label: (c) => c.country,
    tie: (a, b) => byText(a.country, b.country),
    other: (d) => d.other,
    unattributed: (d) => d.unplaced,
    otherLabel: "other countries",
    unattributedKey: NODE_UNPLACED_KEY,
    unattributedLabel: "unplaced",
  });
}
