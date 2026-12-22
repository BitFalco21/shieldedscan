import type { QueryResultRow } from "pg";
import type { CountryRecordRow, HostingRecordRow } from "@/domain";
import { createPool } from "../pg-pool";
import { loadRecentBlocks, type StoredBlock } from "./releases";
import "../pg-types";

/**
 * One read of the crawler's tables, taken whole so every route derives from the same rows (a
 * summary count and a map cell read seconds apart could disagree). Fresh for 30 s, then served
 * stale while one background read replaces it (`createSnapshotCache`); the routes are pure
 * functions over this object (`derive.ts`), testable against real rows without a network.
 *
 * The rows carry full addresses (needed to join and to hash) and nothing below this module may
 * serialise one. `derive.ts` reads `host`/`port` only through `anonId`/`subnet24`.
 */

/**
 * A node counts as answering when it answered a handshake within this window of the read.
 * Answers are intermittent, so a shorter window undercounts badly (three hours counts about half
 * of what a day does). Every tab reads the same window, so a hub on the topology is always a row
 * in the node list. Everything outside it is "not answering", true both of an address that never
 * answered and of one that last did days ago; the summary's `neverAnswered` is the only figure
 * that means never.
 */
export const REACHABLE_WINDOW_SEC = 24 * 60 * 60;
/**
 * A node that accepted and then closed with nothing sent (most likely full) counts as active only
 * if it completed a real handshake within this window. The handshake shows the program on the port
 * is a Zcash node; keeping the window short limits the count of a node that died behind a port
 * forwarder, which looks the same from outside.
 */
export const FULL_PROOF_WINDOW_SEC = 72 * 60 * 60;
/** Enough finished crawls for seven days at a 10-minute cadence — the maturity rule's horizon. */
export const CRAWL_HISTORY_LIMIT = 1_008;

/**
 * Rows one snapshot reads of the two lists strangers can lengthen: tens of thousands of addresses
 * that do not answer, and about half a million advertisements, are normal. Past a limit the exact
 * figures are counted in SQL instead (`GhostTotals`, `LinkTotals`), so no cut list is ever counted
 * as the whole.
 */
export const MAX_GHOST_ROWS = 150_000;
export const MAX_LINK_ROWS = 1_000_000;

export interface LiveNodeRow {
  host: string;
  port: number;
  network: string;
  user_agent: string | null;
  protocol_version: number | null;
  /** The height the node declared in its last `version` message. */
  best_height: number | null;
  ping_ms: number | null;
  first_seen: number;
  last_reachable: number;
  country: string | null;
  city: string | null;
  lat: number | null;
  lon: number | null;
  asn: number | null;
  asn_org: string | null;
  tor_exit: boolean;
  reached: number;
  attempted: number;
}

export interface GhostNodeRow {
  host: string;
  port: number;
  network: string;
  tor_exit: boolean;
  country: string | null;
  lat: number | null;
  lon: number | null;
  last_error: string | null;
  last_attempt: number | null;
  /** Non-null on a node that answered once and has since gone quiet past the window. */
  last_reachable: number | null;
  /** When a probe last found it running but full; null if never. */
  last_full: number | null;
}

export interface LinkRow {
  from_host: string;
  from_port: number;
  to_host: string;
  to_port: number;
}

/** The whole not-answering set, counted. */
export interface GhostTotals {
  known: number;
  everReachable: number;
  ipv6: number;
  tor: number;
  /** Never-answered nodes that were dialled, by recorded error with its address removed. */
  failures: Array<{ last_error: string; nodes: number }>;
  places: Array<{ lat: number; lon: number; nodes: number }>;
}

/** Every advertisement from a live node, counted. */
export interface LinkTotals {
  edges: number;
  /** Distinct not-answering addresses the live nodes advertise. */
  ghosts: number;
  outDeg: Array<{ host: string; port: number; edges: number }>;
}

export interface CrawlRow {
  started_at: number;
  finished_at: number;
  attempted: number;
  reachable: number;
  new_nodes: number;
}

/** One stored line of the daily release record; '' and -1 are the table's "none declared". */
export interface ReleaseDayRow {
  day: string;
  user_agent: string;
  protocol_version: number;
  nodes: number;
  behind_tip: number;
  tip_unknown: number;
}

/** How many days of the release record a snapshot carries — the trend line's whole reach. */
export const RELEASE_HISTORY_DAYS = 400;

export interface NetmapSnapshot {
  /** Unix seconds the snapshot was taken at; every `asOf` reads this. */
  at: number;
  live: LiveNodeRow[];
  /** Nodes outside the window. When cut: those that once answered, then the longest known. */
  ghosts: GhostNodeRow[];
  /** Advertisements FROM a live node, to any address we hold. When cut: those to live nodes first. */
  links: LinkRow[];
  /** Present only when `ghosts` was cut at its limit; absent means the rows are the whole. */
  ghostTotals?: GhostTotals;
  /** Present only when either list was cut. */
  linkTotals?: LinkTotals;
  /** Oldest first, the newest `CRAWL_HISTORY_LIMIT`. */
  crawls: CrawlRow[];
  crawlsTotal: number;
  firstCrawlStartedAt: number | null;
  /** Our follower's recent blocks with arrival stamps — the tip a node's height is held against. */
  recentBlocks: StoredBlock[];
  /** Oldest first; empty until the crawler has created and written the table. */
  releaseDays: ReleaseDayRow[];
  /** The hosting record, oldest first, stored whole; empty until the crawler writes it. */
  hostingDays: HostingRecordRow[];
  /** The country record, oldest first, stored whole; empty until the crawler writes it. */
  countryDays: CountryRecordRow[];
}

export interface NetmapReader {
  read(): Promise<NetmapSnapshot>;
  close(): Promise<void>;
}

/** How long a snapshot is handed out without even starting a re-read. */
export const FRESH_MS = 30_000;
/**
 * How old a snapshot may be and still be served while a re-read runs. Past this a reader WAITS
 * on the read: a read that has failed for five minutes is an outage, and an outage must reach
 * the page as `DataUnavailable` rather than hide behind a snapshot forever. Every payload's
 * `asOf` reads the snapshot's own `at`, so a served-stale snapshot is dated, never disguised.
 */
export const STALE_MAX_MS = 5 * 60_000;

export interface SnapshotCache<T> {
  read(): Promise<T>;
}

/**
 * Stale-while-revalidate over one loader, single-flight.
 *
 * A rebuild can take over ten seconds (per-node probe totals over a large `net_probe`), longer
 * than the frontend's per-request timeout, so readers must not block on it. A reader is handed
 * the last snapshot at once and the re-read runs behind it; only a cold process, or a cache older
 * than `STALE_MAX_MS`, waits. A failed re-read keeps the last good snapshot and is never cached as
 * the answer.
 */
export function createSnapshotCache<T>(
  load: () => Promise<T>,
  now: () => number = Date.now,
  fresh = FRESH_MS,
  staleMax = STALE_MAX_MS,
): SnapshotCache<T> {
  let cached: { at: number; value: T } | null = null;
  let inflight: Promise<T> | null = null;
  const refresh = (): Promise<T> =>
    (inflight ??= load()
      .then((value) => {
        cached = { at: now(), value };
        return value;
      })
      .finally(() => {
        inflight = null;
      }));
  return {
    async read() {
      const age = cached ? now() - cached.at : Infinity;
      if (cached && age < fresh) return cached.value;
      const pending = refresh();
      if (cached && age < staleMax) {
        // Served stale; the refresh's outcome belongs to a later reader, so its rejection must
        // not become an unhandled one here.
        pending.catch(() => {});
        return cached.value;
      }
      return pending;
    },
  };
}

type Queryable = { query: ReturnType<typeof createPool>["query"] };

/**
 * The daily release record, oldest first. The table is the crawler's, created on its boot, so an
 * API that starts first finds it absent: that is an empty history, not a failed snapshot, rather
 * than losing every `/network` tab to a table only one tab reads.
 */
async function loadReleaseDays(pool: Queryable, at: number): Promise<ReleaseDayRow[]> {
  const exists = await pool.query<{ ok: boolean }>(
    `SELECT to_regclass('public.net_release_day') IS NOT NULL AS ok`,
  );
  if (!exists.rows[0]?.ok) return [];
  const { rows } = await pool.query<ReleaseDayRow>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, user_agent, protocol_version, nodes, behind_tip,
            tip_unknown
     FROM net_release_day
     WHERE day >= (to_timestamp($1) AT TIME ZONE 'UTC')::date - $2::int
     ORDER BY day, nodes DESC, user_agent, protocol_version`,
    [at, RELEASE_HISTORY_DAYS],
  );
  return rows;
}

/**
 * The daily hosting record, oldest first. Like the release record, the table is the crawler's: an
 * API that starts before a crawler new enough to create it reads an empty history.
 */
async function loadHostingDays(pool: Queryable, at: number): Promise<HostingRecordRow[]> {
  const exists = await pool.query<{ ok: boolean }>(
    `SELECT to_regclass('public.net_asn_day') IS NOT NULL AS ok`,
  );
  if (!exists.rows[0]?.ok) return [];
  const { rows } = await pool.query<{ day: string; asn: string; org: string; nodes: number }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, asn::text AS asn, asn_org AS org, nodes
     FROM net_asn_day
     WHERE day >= (to_timestamp($1) AT TIME ZONE 'UTC')::date - $2::int
     ORDER BY day, nodes DESC, asn`,
    [at, RELEASE_HISTORY_DAYS],
  );
  return rows.map((r) => ({ day: r.day, asn: Number(r.asn), org: r.org, nodes: r.nodes }));
}

/**
 * The daily country record, oldest first, '' read back as null (unplaced). The table is the
 * crawler's: an API that starts before a crawler new enough to create it reads an empty history,
 * never a failed snapshot, so deploy order cannot take `/network` down.
 */
async function loadCountryDays(pool: Queryable, at: number): Promise<CountryRecordRow[]> {
  const exists = await pool.query<{ ok: boolean }>(
    `SELECT to_regclass('public.net_country_day') IS NOT NULL AS ok`,
  );
  if (!exists.rows[0]?.ok) return [];
  const { rows } = await pool.query<{ day: string; country: string; nodes: number }>(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, country, nodes
     FROM net_country_day
     WHERE day >= (to_timestamp($1) AT TIME ZONE 'UTC')::date - $2::int
     ORDER BY day, nodes DESC, country`,
    [at, RELEASE_HISTORY_DAYS],
  );
  return rows.map((r) => ({
    day: r.day,
    country: r.country === "" ? null : r.country,
    nodes: r.nodes,
  }));
}

/**
 * The rows a query finds, or past `limit` the first of them in `order`. Read unordered first: the
 * whole list almost always fits, and sorting it would spill to disk on every refresh. One row over
 * the limit is how a cut is noticed.
 */
async function readUpTo<Row extends QueryResultRow>(
  pool: Queryable,
  sql: string,
  order: string,
  since: number,
  limit: number,
): Promise<{ rows: Row[]; cut: boolean }> {
  const { rows } = await pool.query<Row>(`${sql} LIMIT $2`, [since, limit + 1]);
  if (rows.length <= limit) return { rows, cut: false };
  const first = await pool.query<Row>(`${sql} ORDER BY ${order} LIMIT $2`, [since, limit]);
  return { rows: first.rows, cut: true };
}

async function countGhosts(pool: Queryable, since: number): Promise<GhostTotals> {
  const [counts, failures, places] = await Promise.all([
    pool.query<{ known: number; ever: number; ipv6: number; tor: number }>(
      `SELECT count(*)::int AS known,
              count(last_reachable)::int AS ever,
              (count(*) FILTER (WHERE network = 'ipv6'))::int AS ipv6,
              (count(*) FILTER (WHERE network = 'torv3' OR tor_exit))::int AS tor
       FROM net_node WHERE last_reachable IS NULL OR last_reachable < $1`,
      [since],
    ),
    // Socket errors end in the address; without it (and any digits) the texts fall in few groups.
    pool.query<{ last_error: string; nodes: number }>(
      `SELECT regexp_replace(regexp_replace(last_error, '\\s\\S*:\\d+.*$', ''), '\\d+', '', 'g')
                AS last_error,
              count(*)::int AS nodes
       FROM net_node
       WHERE last_reachable IS NULL AND last_attempt IS NOT NULL AND last_error IS NOT NULL
       GROUP BY 1`,
    ),
    pool.query<{ lat: number; lon: number; nodes: number }>(
      `SELECT lat, lon, count(*)::int AS nodes FROM net_node
       WHERE (last_reachable IS NULL OR last_reachable < $1)
         AND lat IS NOT NULL AND lon IS NOT NULL
       GROUP BY lat, lon`,
      [since],
    ),
  ]);
  const c = counts.rows[0]!;
  return {
    known: c.known,
    everReachable: c.ever,
    ipv6: c.ipv6,
    tor: c.tor,
    failures: failures.rows,
    places: places.rows,
  };
}

async function countLinks(pool: Queryable, since: number): Promise<LinkTotals> {
  const from = `FROM net_link l
    JOIN net_node a ON a.host = l.from_host AND a.port = l.from_port
    JOIN net_node b ON b.host = l.to_host AND b.port = l.to_port
    WHERE a.last_reachable >= $1`;
  const [outDeg, ghosts] = await Promise.all([
    pool.query<{ host: string; port: number; edges: number }>(
      `SELECT a.host, a.port, count(*)::int AS edges ${from} GROUP BY a.host, a.port`,
      [since],
    ),
    pool.query<{ ghosts: number }>(
      `SELECT count(*)::int AS ghosts FROM (
         SELECT DISTINCT b.host, b.port ${from}
           AND (b.last_reachable IS NULL OR b.last_reachable < $1)
       ) g`,
      [since],
    ),
  ]);
  return {
    edges: outDeg.rows.reduce((sum, r) => sum + r.edges, 0),
    ghosts: ghosts.rows[0]!.ghosts,
    outDeg: outDeg.rows,
  };
}

export function createNetmapReader(
  connection?: string,
  limits = { ghosts: MAX_GHOST_ROWS, links: MAX_LINK_ROWS },
): NetmapReader {
  const POOL = { max: 2, statement_timeout: 20_000 } as const;
  const pool = createPool(connection, POOL);
  async function load(): Promise<NetmapSnapshot> {
    const at = Math.floor(Date.now() / 1000);
    const since = at - REACHABLE_WINDOW_SEC;
    const [
      live,
      ghosts,
      links,
      crawls,
      crawlMeta,
      recentBlocks,
      releaseDays,
      hostingDays,
      countryDays,
    ] = await Promise.all([
      pool.query<LiveNodeRow>(
        `SELECT n.host, n.port, n.network, n.user_agent, n.protocol_version, n.best_height,
                n.ping_ms,
                n.first_seen, n.last_reachable, n.country, n.city, n.lat, n.lon, n.asn, n.asn_org,
                n.tor_exit, COALESCE(p.reached, 0) AS reached, COALESCE(p.attempted, 0) AS attempted
         FROM net_node n
         LEFT JOIN LATERAL (
           SELECT count(*) FILTER (WHERE ok)::int AS reached, count(*)::int AS attempted
           FROM net_probe WHERE net_probe.host = n.host AND net_probe.port = n.port
         ) p ON true
         WHERE n.last_reachable IS NOT NULL AND n.last_reachable >= $1`,
        [since],
      ),
      readUpTo<GhostNodeRow>(
        pool,
        `SELECT host, port, network, tor_exit, country, lat, lon, last_error, last_attempt,
                last_reachable, last_full
         FROM net_node
         WHERE last_reachable IS NULL OR last_reachable < $1`,
        "last_reachable DESC NULLS LAST, first_seen, host, port",
        since,
        limits.ghosts,
      ),
      readUpTo<LinkRow>(
        pool,
        `SELECT l.from_host, l.from_port, l.to_host, l.to_port
         FROM net_link l
         JOIN net_node a ON a.host = l.from_host AND a.port = l.from_port
         JOIN net_node b ON b.host = l.to_host AND b.port = l.to_port
         WHERE a.last_reachable IS NOT NULL AND a.last_reachable >= $1`,
        "b.last_reachable DESC NULLS LAST, b.first_seen",
        since,
        limits.links,
      ),
      pool.query<CrawlRow>(
        `SELECT started_at, finished_at, attempted, reachable, new_nodes
         FROM net_crawl WHERE finished_at IS NOT NULL
         ORDER BY id DESC LIMIT $1`,
        [CRAWL_HISTORY_LIMIT],
      ),
      pool.query<{ total: number; first_started_at: number | null }>(
        `SELECT count(*)::int AS total, min(started_at) AS first_started_at
         FROM net_crawl WHERE finished_at IS NOT NULL`,
      ),
      loadRecentBlocks(pool),
      loadReleaseDays(pool, at),
      loadHostingDays(pool, at),
      loadCountryDays(pool, at),
    ]);
    return {
      at,
      live: live.rows,
      ghosts: ghosts.rows,
      links: links.rows,
      ...(ghosts.cut ? { ghostTotals: await countGhosts(pool, since) } : {}),
      ...(ghosts.cut || links.cut ? { linkTotals: await countLinks(pool, since) } : {}),
      crawls: crawls.rows.reverse(),
      crawlsTotal: crawlMeta.rows[0]?.total ?? 0,
      firstCrawlStartedAt: crawlMeta.rows[0]?.first_started_at ?? null,
      recentBlocks,
      releaseDays,
      hostingDays,
      countryDays,
    };
  }

  const cache = createSnapshotCache(load);
  return { read: () => cache.read(), close: () => pool.end() };
}
