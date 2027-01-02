/**
 * The shared edge cache for server-rendered pages: how long a CDN may answer a route without asking
 * the server, and which query parameters make a different page. Two CDNs read it, each through a
 * header only it understands: Cloudflare in front of our own server, Netlify on the standby copy.
 *
 * Emitted from `next.config.ts` so the headers ride the function's own response, which is what the
 * CDN stores. `src/proxy.ts` cannot do this: on Netlify it runs as an edge function in front of the
 * cache, so what it adds never reaches the stored copy. With `Netlify-CDN-Cache-Control` present,
 * `@netlify/plugin-nextjs` leaves both cache headers alone, so the browser and Cloudflare keep Next's
 * `private, no-store` and only Netlify's CDN shares a copy.
 *
 * The oldest copy a reader can get is `freshSeconds + staleSeconds` (the first visitor after a quiet
 * spell, who triggers the refresh). Each route's pair is chosen so that age is harmless for what the
 * page states. No `stale-if-error`: Netlify does not document it, and a directive we cannot rely on
 * would read as a guarantee.
 *
 * A render with a section that did not load answers 200 and is stored like any other: a response
 * header cannot depend on the render (`next.config.ts` conditions match the request only). That is
 * acceptable because the section says it could not be read and states no figure, and
 * stale-while-revalidate replaces it on the first revalidation after its fresh window. On the
 * day-long stale windows it outlives that window only for the first request after a quiet spell,
 * the request that triggers its replacement; a warmer keeps those
 * pages requested. Flight responses stay cached too, so client navigations
 * under load share a render instead of costing one per click; a retry may get the stored copy once.
 */

export interface EdgeCachePolicy {
  /** A `next.config.ts` `source` pattern. */
  source: string;
  /** Seconds the CDN answers with its copy without asking the function. */
  freshSeconds: number;
  /**
   * Seconds after that during which the CDN still answers with the old copy while one request
   * renders the new one behind it. 0 where a stale copy is never acceptable.
   */
  staleSeconds: number;
  /**
   * Every query parameter the page reads. The plugin's default cache key names only `_rsc` and
   * `__nextDataReq`, so a parameter missing here would serve one filter's page under another.
   */
  query: readonly string[];
  /** Parameters that change the page without its render reading them: in the browser or the proxy. */
  clientQuery?: readonly string[];
}

const CURSOR = ["before", "after"] as const;
const DAY = 86_400;

export const EDGE_CACHE_POLICIES: readonly EdgeCachePolicy[] = [
  // The live feed polls `/api/live` on top of both lists, and every row carries its own block and
  // time, so a 40-second-old first paint is a list missing its newest rows, not a wrong one. Ten
  // seconds, not five: Netlify's shared durable layer bypassed the five-second copies, so each
  // edge machine rendered its own.
  { source: "/txs", freshSeconds: 10, staleSeconds: 30, query: ["kind", "pool", ...CURSOR] },
  { source: "/blocks", freshSeconds: 10, staleSeconds: 30, query: CURSOR },
  // The page prints the height its balances were read at.
  { source: "/rich-list", freshSeconds: 10, staleSeconds: 60, query: CURSOR },
  // Rolling windows of a day or more: half a minute moves no figure that matters.
  { source: "/miners", freshSeconds: 10, staleSeconds: 30, query: ["window"] },
  { source: "/miners/:pool", freshSeconds: 10, staleSeconds: 30, query: ["window"] },
  // Whole days counted through the last one, and the address table prints the block its balances
  // were read at: a minute-old copy states nothing stale.
  { source: "/exchanges", freshSeconds: 60, staleSeconds: 300, query: ["window", "exchange"] },
  { source: "/revived-supply", freshSeconds: 60, staleSeconds: 300, query: ["window"] },
  // No stale copies: these pages print no height, a balance a reader waits on must be current,
  // and a name page is a payment destination. Ten seconds absorbs a burst on one link.
  { source: "/address/:addr", freshSeconds: 10, staleSeconds: 0, query: ["name", ...CURSOR] },
  { source: "/name/:name", freshSeconds: 10, staleSeconds: 0, query: [] },
  // A verdict about a live enclave: a stale copy would show an old check as current. The page
  // also re-judges staleness against the reader's clock, so a copy this old can only read stale.
  { source: "/network/attestations", freshSeconds: 30, staleSeconds: 0, query: [] },
  // Checked once an hour, and the page judges their age against the reader's clock.
  { source: "/wallet-servers", freshSeconds: 60, staleSeconds: 300, query: [] },
  // Third-party prices: the API refuses figures older than 30 minutes, and a copy must not
  // outlive that by much.
  { source: "/compare/all", freshSeconds: 60, staleSeconds: 300, query: [] },
  // The former ISR pages: each prints the block or instant it was read at, most with a live layer
  // on top, and they render on request so a build never reads the API. A day of stale window is
  // what ISR gave them (the plugin's is a year): a reader never waits on a render, and while the
  // API is down a page that cannot render at all retries behind the last good copy, provided
  // Netlify does not store the failed render (undocumented: check `cache-status` on a deploy).
  // Their figures come from `getCachedDataSource`, which a warmer keeps young.
  ...[
    "/",
    "/analytics",
    "/fact-check",
    "/halving",
    "/learn",
    "/mining-cost",
    "/network",
    "/network/health",
    "/network/map",
    "/network/software",
    "/network/software/:client",
    "/network/upgrade",
    "/pulse",
    "/quantum",
    "/stats",
    "/stats/shielded",
  ].map((source) => ({ source, freshSeconds: 60, staleSeconds: DAY, query: [] })),
  // The agent's console: its start cards each print the block or the period they cover.
  { source: "/ai-agent", freshSeconds: 60, staleSeconds: 300, query: [] },
  // The proxy serves `/shielded?view=shielded` from `/shielded/pools`; the two must agree.
  ...["/shielded", "/shielded/pools"].map((source) => ({
    source,
    freshSeconds: 60,
    staleSeconds: DAY,
    query: [],
    clientQuery: ["view"],
  })),
  // Day- and month-grain series, and reference content with its `asOf` printed.
  { source: "/charts", freshSeconds: 300, staleSeconds: DAY, query: [] },
  {
    source: "/charts/:slug",
    freshSeconds: 3600,
    staleSeconds: DAY,
    query: [],
    clientQuery: ["range"],
  },
  { source: "/zips", freshSeconds: 3600, staleSeconds: DAY, query: [] },
];

/** Pages with no data to read, prerendered by the build and shared for as long as a release lives. */
export const STATIC_PAGES: readonly string[] = [
  "/about",
  "/api-docs",
  "/brand",
  "/donate",
  "/ecosystem",
  "/mcp",
  "/privacy",
  "/satoshi",
  "/terms",
];

/** The CDN directive for one policy. `durable` shares one render across every edge node. */
export function edgeCacheControl(policy: EdgeCachePolicy): string {
  return [
    "public",
    `s-maxage=${policy.freshSeconds}`,
    ...(policy.staleSeconds > 0 ? [`stale-while-revalidate=${policy.staleSeconds}`] : []),
    "durable",
  ].join(", ");
}

export interface EdgeCacheHeader {
  key: string;
  value: string;
}

/**
 * The headers for one policy. `Netlify-Vary` is merged by the plugin with its own defaults (`_rsc`,
 * the router headers), so HTML and flight payloads never share an entry. `|` is Netlify's separator.
 */
export function edgeCacheHeaders(policy: EdgeCachePolicy): EdgeCacheHeader[] {
  return [
    { key: "Netlify-CDN-Cache-Control", value: edgeCacheControl(policy) },
    ...(policy.query.length > 0
      ? [{ key: "Netlify-Vary", value: `query=${policy.query.join("|")}` }]
      : []),
  ];
}

/**
 * The longest stale copy Cloudflare may serve. Netlify's day-long windows rely on a warmer that keeps
 * the copy young; Cloudflare keeps one per city, so the first visitor there after a quiet night
 * would get last night's page. Five minutes still covers a restart of the server.
 */
export const CLOUDFLARE_MAX_STALE_SECONDS = 300;

/**
 * The same policy for Cloudflare, which consumes this header and never forwards it. It takes effect
 * only on paths a Cache Rule makes eligible. Cloudflare keys on the whole query string, so no
 * parameter can answer for another. `page-query.ts` drops most parameters a page does not read; a
 * referral parameter stays, and each new value of one costs a render, bounded by the crawl guard.
 *
 * Two answers must not carry it, because Cloudflare ignores `Vary: RSC` and stores what it is told
 * to: a flight request's (`next.config.ts` leaves it off, so neither kind of answer can fill the
 * other's URL) and anything but a good page (`server/Caddyfile` removes it from a 3xx, 4xx or 5xx).
 */
export function cloudflareCacheHeader(policy: EdgeCachePolicy): EdgeCacheHeader {
  const stale = Math.min(policy.staleSeconds, CLOUDFLARE_MAX_STALE_SECONDS);
  return {
    key: "Cloudflare-CDN-Cache-Control",
    value: `public, max-age=${policy.freshSeconds}${stale > 0 ? `, stale-while-revalidate=${stale}` : ""}`,
  };
}
