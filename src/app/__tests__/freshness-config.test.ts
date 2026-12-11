import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EDGE_CACHE_POLICIES } from "@/lib/edge-cache";

/**
 * The freshness contract.
 *
 * Next serves an expired cache entry as-is and refreshes behind the response, so on a
 * low-traffic site the first visitor after an idle period sees stale data. Routes whose job
 * is to be current declare `fetchCache = "force-no-store"`; pages that print the block they were
 * read at keep a minute of Data Cache, are shared through the edge cache, and the busiest are
 * refreshed by the warmer.
 *
 * No page that reads the API is rendered at build: a slow API must never fail a deploy.
 *
 * This proves the declarations exist and that every new query-driven route is classified.
 * It proves nothing about what the deployed site serves; only a first request against
 * production after an idle period does that.
 *
 * Discovery is by `searchParams`, which selects the list and query routes. Detail routes
 * (`/block/[id]`, `/tx/[txid]`) are cached against reorg depth by `blockRevalidate`, a
 * different contract.
 */

const appDir = join(process.cwd(), "src", "app");

/** Every `page.tsx` under `src/app`, as a route path. */
function routePages(dir: string, route = ""): { route: string; source: string }[] {
  const out: { route: string; source: string }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      out.push(...routePages(path, `${route}/${entry.name}`));
    } else if (entry.name === "page.tsx") {
      out.push({ route: route === "" ? "/" : route, source: readFileSync(path, "utf8") });
    }
  }
  return out;
}

const pages = routePages(appDir);
const queryRoutes = pages.filter((p) => p.source.includes("searchParams"));
const FRESH = 'export const fetchCache = "force-no-store";';
const DYNAMIC = 'export const dynamic = "force-dynamic";';

/**
 * Routes that must never be served from a stale cache entry.
 *
 * `/search` is here because resolution decides whether an identifier EXISTS, and a stale
 * answer 404s a block that was just mined.
 */
const MUST_BE_FRESH = [
  "/address/[addr]",
  "/blocks",
  // Third-party figures are not exempt: a cached 200 is replayed without asking the API, so
  // the API's own 30-minute staleness limit cannot protect the reader.
  "/compare",
  "/cross-chain",
  // `?range=` makes this dynamic; a stale entry hurts a narrow window most, since it is mostly
  // made of recent rows.
  "/cross-chain/flows",
  // Same `?range=` as flows. Its adapter memoises for one minute per instance, which is
  // bounded; the durable Data Cache is not.
  "/cross-chain/protocols",
  // The same `?range=` and the same one-minute adapter memo.
  "/cross-chain/tokens",
  // Whole-day windows ending at the last counted day; the adapter's minute memo stands in.
  "/exchanges",
  // The same whole-day windows, from the coin-age table; the adapter's minute memo stands in.
  "/revived-supply",
  "/mempool",
  // The node map's dynamic tab: a filter and a cursor over figures recomputed every crawl.
  "/network/nodes",
  "/reorgs",
  // Keyset lists whose first page would otherwise be a stale ranking.
  "/mining",
  "/miners",
  "/miners/[pool]",
  "/rich-list",
  "/search",
  "/txs",
];

/** Query routes left cached on purpose, each with the reason it is not a freshness risk. */
const DELIBERATELY_CACHED: string[] = [
  // Its only query is `?waiting=1`, the waiting page's own re-render marker; it changes what a
  // failed hub read shows, not how the transaction is read, which stays the detail page's cache.
  "/tx/[txid]",
];

describe("freshness configuration", () => {
  it("classifies every query-driven route as fresh or deliberately cached", () => {
    // A new list page must not slip in unclassified and silently inherit the stale read.
    expect(queryRoutes.map((p) => p.route).sort()).toEqual(
      [...MUST_BE_FRESH, ...DELIBERATELY_CACHED].sort(),
    );
  });

  it.each(MUST_BE_FRESH)("%s opts out of the fetch Data Cache", (route) => {
    const page = pages.find((p) => p.route === route);
    expect(page, `no page.tsx for ${route}`).toBeDefined();
    expect(page?.source).toContain(FRESH);
  });

  /**
   * `/halving` has no `searchParams`, so discovery cannot see it. It stays cached: the
   * countdown moves by seconds per day, it prints the block height it was read at, and the
   * warmer keeps it current.
   */
  it("keeps /halving edge-cached, with a warmer slot", () => {
    const page = pages.find((p) => p.route === "/halving");
    expect(page, "no page.tsx for /halving").toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
  });

  /**
   * `/stats` and `/stats/shielded` stay cached: they are built to be linked, print the block
   * and instant their figures were read at, and a live layer polls `/api/stats` on top.
   */
  it.each(["/stats", "/stats/shielded"])("keeps %s edge-cached", (route) => {
    const page = pages.find((p) => p.route === route);
    expect(page, `no page.tsx for ${route}`).toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
  });

  /**
   * The two `/shielded` views are told apart by `?view=`, which the edge proxy turns into a path
   * so neither page reads the query and both stay prerendered. The live layer polls
   * `/api/supply` on top of the default view.
   */
  it.each(["/shielded", "/shielded/pools"])("keeps %s edge-cached, with no scan word", (route) => {
    const page = pages.find((p) => p.route === route);
    expect(page, `no page.tsx for ${route}`).toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    expect(page?.source).not.toContain("searchParams");
  });

  it("keeps the all-pools view's live endpoint out of every cache", () => {
    const route = readFileSync(join(appDir, "api", "supply", "route.ts"), "utf8");
    expect(route).toContain(FRESH);
  });

  /**
   * `/pulse` has no query parameter (replay is client state), so discovery cannot see it. It
   * stays cached: frame 0 is a real render for readers without JavaScript, every figure prints
   * its block, and a live layer polls `/api/pulse/live` on top.
   */
  it("keeps /pulse edge-cached, with no scan word", () => {
    const page = pages.find((p) => p.route === "/pulse");
    expect(page, "no page.tsx for /pulse").toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    // Not even in a comment: discovery is a text scan, so the word in prose would file this
    // page under the query-route contract.
    expect(page?.source).not.toContain("searchParams");
  });

  /**
   * `/compare/all` takes no query parameter, so discovery cannot see it. Fresh, like
   * `/compare`: a cached 200 of third-party figures is replayed without asking the API. Its edge
   * copy is bounded instead (six minutes at most, well inside the API's 30-minute limit).
   */
  it("keeps /compare/all fresh, with no scan word", () => {
    const page = pages.find((p) => p.route === "/compare/all");
    expect(page, "no page.tsx for /compare/all").toBeDefined();
    expect(page?.source).toContain(FRESH);
    // Not even in a comment, as for `/pulse` above.
    expect(page?.source).not.toContain("searchParams");
  });

  /**
   * `/network/attestations` reads no query parameter, so discovery cannot see it. Fresh: it states
   * a verdict about a live enclave, and a replayed Data Cache entry would show an old check as the
   * newest one.
   */
  it("keeps /network/attestations fresh, with no scan word", () => {
    const page = pages.find((p) => p.route === "/network/attestations");
    expect(page, "no page.tsx for /network/attestations").toBeDefined();
    expect(page?.source).toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    expect(page?.source).not.toContain("searchParams");
  });

  it("keeps the ledger's own live endpoints out of every cache", () => {
    // The page may be cached; the endpoints that refresh it may not.
    for (const route of ["live", "window"]) {
      const source = readFileSync(join(appDir, "api", "pulse", route, "route.ts"), "utf8");
      expect(source, route).toContain(FRESH);
    }
  });

  /**
   * `/mining-cost` reads no query parameter (the tariff band is client state). Cached: the
   * height its terms were read at is printed, so a stale render is visibly dated.
   */
  it("keeps /mining-cost edge-cached, with no scan word", () => {
    const page = pages.find((p) => p.route === "/mining-cost");
    expect(page, "no page.tsx for /mining-cost").toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    expect(page?.source).not.toContain("searchParams");
  });

  /**
   * The prerendered `/network` tabs read no query parameter (lens, toggles and camera are
   * client state). Cached: the crawl's instant is printed, so a stale render is visibly dated.
   */
  it.each([
    "/network",
    "/network/map",
    "/network/software",
    "/network/software/[client]",
    "/network/upgrade",
    "/network/health",
  ])("keeps %s edge-cached, with no scan word", (route) => {
    const page = pages.find((p) => p.route === route);
    expect(page, `no page.tsx for ${route}`).toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    expect(page?.source).not.toContain("searchParams");
  });

  it("keeps the sky's own endpoint out of every cache", () => {
    // The tab may be cached; the graph it fetches after mount may not.
    const route = readFileSync(join(appDir, "api", "network", "topology", "route.ts"), "utf8");
    expect(route).toContain(FRESH);
  });

  it("keeps /fact-check edge-cached — sourced prose, and every live row prints its own height", () => {
    const page = pages.find((p) => p.route === "/fact-check");
    expect(page, "no page.tsx for /fact-check").toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    expect(page?.source).toContain("getCachedDataSource()");
  });

  it("keeps /quantum edge-cached — committed plan, figures printed at their block or as daily closes", () => {
    const page = pages.find((p) => p.route === "/quantum");
    expect(page, "no page.tsx for /quantum").toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
    expect(page?.source).toContain("getCachedDataSource()");
    expect(EDGE_CACHE_POLICIES.find((p) => p.source === "/quantum")).toMatchObject({
      freshSeconds: 60,
    });
  });

  it("keeps /zips edge-cached — reference content, asOf printed on the page", () => {
    const page = pages.find((p) => p.route === "/zips");
    expect(page, "no page.tsx for /zips").toBeDefined();
    expect(page?.source).not.toContain(FRESH);
    expect(page?.source).toContain(DYNAMIC);
  });

  it("keeps the stats's own live endpoint out of every cache", () => {
    // The page may be cached; the endpoint that refreshes it may not.
    const route = readFileSync(join(appDir, "api", "stats", "route.ts"), "utf8");
    expect(route).toContain(FRESH);
  });

  it("leaves the homepage on its minute of Data Cache, shared through the edge cache", () => {
    // The opt-out would make every homepage render read the API afresh; the edge cache absorbs
    // traffic spikes and the warmer keeps it current.
    const home = pages.find((p) => p.route === "/");
    expect(home?.source).not.toContain(FRESH);
    expect(home?.source).toContain(DYNAMIC);
  });
});

describe("cache warmer", () => {
  const warmer = readFileSync(
    join(process.cwd(), "netlify", "functions", "warm-cache.mjs"),
    "utf8",
  );

  it("runs on a schedule", () => {
    expect(warmer).toMatch(/schedule:\s*"(\*|[0-9,*/-]+)\s/);
  });

  it("warms the homepage, which keeps its cache", () => {
    const paths = /const PATHS = \[([^\]]*)\]/.exec(warmer)?.[1] ?? "";
    expect(paths).toContain('"/"');
  });

  it("warms /halving, which prints a per-block figure and keeps its cache", () => {
    // A cached page with a tip-derived number needs something other than a reader to trigger
    // its refresh.
    const paths = /const PATHS = \[([^\]]*)\]/.exec(warmer)?.[1] ?? "";
    expect(paths).toContain('"/halving"');
  });

  it("warms /stats, which prints a per-block figure and keeps its cache", () => {
    const paths = /const PATHS = \[([^\]]*)\]/.exec(warmer)?.[1] ?? "";
    expect(paths).toContain('"/stats"');
  });

  it("warms both /shielded views, each through the URL readers use", () => {
    const paths = /const PATHS = \[([^\]]*)\]/.exec(warmer)?.[1] ?? "";
    expect(paths).toContain('"/shielded"');
    expect(paths).toContain('"/shielded?view=shielded"');
  });

  it("warms /pulse, whose frame 0 is built from a block height it prints", () => {
    const paths = /const PATHS = \[([^\]]*)\]/.exec(warmer)?.[1] ?? "";
    expect(paths).toContain('"/pulse"');
  });

  it("is discoverable by Netlify from committed config, not the dashboard", () => {
    const toml = readFileSync(join(process.cwd(), "netlify.toml"), "utf8");
    expect(toml).toMatch(/\[functions\]/);
    expect(toml).toMatch(/directory\s*=\s*"netlify\/functions"/);
  });
});

/** Where `/address/[addr]` maps to `/address/:addr`, the edge-cache pattern. */
const edgePattern = (route: string): string => route.replace(/\[([^\]]+)\]/g, ":$1");
const edgeCached = new Set(EDGE_CACHE_POLICIES.map((p) => p.source));

/**
 * A slow or absent API must delay at most one reader's first render, never a deploy. A page that
 * reads the API must therefore be one Next cannot prerender: declared `force-dynamic`, reading
 * the query, or a dynamic segment with no build-time list of params. `next build` with the API
 * pointed at a closed port is the end-to-end check; this keeps a new page from slipping in.
 */
describe("no page reads the API at build time", () => {
  const readsApi = pages.filter((p) =>
    /DataSource\(|loadChartData\(|readNetworkShell\(/.test(p.source),
  );

  it("finds the pages that read the API", () => {
    expect(readsApi.map((p) => p.route)).toEqual(
      expect.arrayContaining(["/", "/txs", "/stats", "/charts/[slug]", "/network/map"]),
    );
  });

  it.each(readsApi.map((p) => p.route))("%s is rendered on request", (route) => {
    const page = pages.find((p) => p.route === route)!;
    const onRequest =
      page.source.includes(DYNAMIC) ||
      page.source.includes("searchParams") ||
      (route.includes("[") && !page.source.includes("generateStaticParams"));
    expect(onRequest).toBe(true);
    expect(page.source).not.toMatch(/export const revalidate = /);
  });

  it.each(pages.filter((p) => p.source.includes(DYNAMIC)).map((p) => p.route))(
    "%s, rendered on request, is shared through the edge cache",
    (route) => expect(edgeCached.has(edgePattern(route))).toBe(true),
  );

  it.each(
    pages
      .filter((p) => p.source.includes(DYNAMIC) && !p.source.includes(FRESH))
      .map((p) => p.route),
  )("%s reads through the cached source, whose figures it dates", (route) => {
    const page = pages.find((p) => p.route === route)!;
    if (!page.source.includes("DataSource")) return;
    expect(page.source).toContain("getCachedDataSource()");
    expect(page.source).not.toMatch(/\bgetDataSource\(/);
  });
});
