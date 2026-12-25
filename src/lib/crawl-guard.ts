/**
 * The answer to a crawler, decided in the proxy before a page is rendered. Every render costs this
 * server CPU even when its response is correct, and one address that asks fast enough would take a
 * whole copy of the site from everyone else.
 *
 * Two pure decisions, testable without a request:
 *  - Known bulk scrapers are refused outright (`isBlockedAgent`). Search engines are not on the
 *    list; they honour `robots.txt`, which keeps them off the detail pages.
 *  - Everyone else is rate-limited per visitor (`RateLimiter`), with one count for the pages that
 *    cost a backend read per identifier and a larger, separate one for every other page. In front of
 *    our own server Cloudflare answers what it can first, so there an ordinary page counts only when
 *    it was really rendered; on Netlify this runs ahead of the CDN and counts every request.
 *
 * Counters live in the process's memory only, written to no disk or log (no visitor logs). On our
 * own server Caddy keeps a visitor on one copy of the site, so the count is exact; on Netlify it is
 * per isolate and approximate. A request with no client identifier is not limited, so a platform change
 * cannot lock everyone out.
 */

/**
 * User agents refused on every path, matched as case-insensitive substrings of self-declared
 * names. An explicit list rather than a "looks like a bot" heuristic: a heuristic wide enough
 * to catch a headless scraper also catches a reader's privacy browser.
 */
export const BLOCKED_AGENTS: readonly string[] = [
  // AI training crawlers. Answer-time fetchers (ChatGPT-User, OAI-SearchBot, PerplexityBot,
  // Claude-Web) are deliberately absent: they fetch one page on a person's question and can
  // cite the site, without enumerating it.
  "GPTBot",
  "ClaudeBot",
  "anthropic-ai",
  "CCBot",
  "Bytespider",
  "Amazonbot",
  "meta-externalagent",
  "FacebookBot",
  "Google-Extended",
  "Applebot-Extended",
  "cohere-ai",
  "Diffbot",
  "ImagesiftBot",
  "omgili",
  "PetalBot",
  "Timpibot",
  // SEO and link-graph scrapers.
  "AhrefsBot",
  "SemrushBot",
  "MJ12bot",
  "DotBot",
  "BLEXBot",
  "DataForSeoBot",
  "serpstatbot",
  "Barkrowler",
];

export function isBlockedAgent(userAgent: string | null): boolean {
  if (!userAgent) return false;
  const ua = userAgent.toLowerCase();
  return BLOCKED_AGENTS.some((name) => ua.includes(name.toLowerCase()));
}

/**
 * The paths that cost a backend round trip, or an image render, per identifier: the detail pages,
 * the paginated lists, search and its lookups, the waiting page's hub poll and the share images.
 * Anything a crawler enumerates.
 */
const EXPENSIVE_PATH =
  /^\/(tx|block|address)\/|^\/(blocks|txs|search|cross-chain)(\/|$)|^\/api\/(hub-queue|resolve|learn)(\/|$)|\/(card|opengraph-image[^/]*)$/;

/** What an open page asks for by itself every few seconds. */
const POLL_PATH = /^\/api\/(live|stats|supply|pulse|network)(\/|$)/;

export function isPollPath(pathname: string): boolean {
  return POLL_PATH.test(pathname);
}

export function isExpensivePath(pathname: string): boolean {
  return EXPENSIVE_PATH.test(pathname);
}

/**
 * Expensive requests a minute from one visitor. Generous because many people can share an address (a
 * mobile carrier, a VPN, one room opening the same transaction) and one such request is cheap.
 */
export const CRAWL_LIMIT = 240;
/** Renders of every other page a minute from one visitor. */
export const PAGE_LIMIT = 300;
/** Polls a minute from one visitor: many open tabs, or a room of people behind one address. */
export const POLL_LIMIT = 600;
export const CRAWL_WINDOW_MS = 60_000;
/** Bound on remembered addresses, so a spoofed-address flood cannot grow the map forever. */
const MAX_TRACKED = 20_000;

/**
 * A fixed-window counter per key. Simpler than a token bucket and good enough: the window is
 * a minute and the limit is far above a person, so the edge of the window does not matter.
 */
export class RateLimiter {
  readonly #hits = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly limit = CRAWL_LIMIT,
    private readonly windowMs = CRAWL_WINDOW_MS,
  ) {}

  /** True when this request is within the allowance; counts it either way. */
  allow(key: string, now = Date.now()): boolean {
    const entry = this.#hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      if (this.#hits.size >= MAX_TRACKED) this.#prune(now);
      this.#hits.set(key, { count: 1, windowStart: now });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }

  #prune(now: number): void {
    for (const [key, entry] of this.#hits) {
      if (now - entry.windowStart >= this.windowMs) this.#hits.delete(key);
    }
    // Still full after dropping the stale ones: forget the oldest half rather than grow.
    if (this.#hits.size >= MAX_TRACKED) {
      let n = 0;
      for (const key of this.#hits.keys()) {
        if (n++ >= MAX_TRACKED / 2) break;
        this.#hits.delete(key);
      }
    }
  }

  /** Test seam. */
  get size(): number {
    return this.#hits.size;
  }
}

/**
 * What a visitor is counted under: an IPv4 address, or the /64 network of an IPv6 one, because a
 * single connection is handed the whole /64 and could use a new address for every request.
 */
export function visitorKey(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return mapped[1]!;
  if (!address.includes(":")) return address;
  const [head = "", tail] = address.toLowerCase().split("::");
  const groups = head === "" ? [] : head.split(":");
  if (tail !== undefined) {
    const after = tail === "" ? [] : tail.split(":");
    while (groups.length < 8 - after.length) groups.push("0");
    groups.push(...after);
  }
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

/** One count per kind of request, so reading pages never uses up a visitor's lookups. */
export interface CrawlLimiters {
  expensive: RateLimiter;
  page: RateLimiter;
  poll: RateLimiter;
}

export const crawlLimiters = (): CrawlLimiters => ({
  expensive: new RateLimiter(CRAWL_LIMIT),
  page: new RateLimiter(PAGE_LIMIT),
  poll: new RateLimiter(POLL_LIMIT),
});

export type CrawlVerdict = "allow" | "blocked-agent" | "throttled";

export interface CrawlRequest {
  pathname: string;
  userAgent: string | null;
  /** The client address as the platform reports it; null means "cannot be limited". */
  clientId: string | null;
}

/** The proxy's matcher already leaves out every static file, so whatever reaches this is counted. */
export function crawlVerdict(
  request: CrawlRequest,
  limiters: CrawlLimiters,
  now = Date.now(),
): CrawlVerdict {
  if (isBlockedAgent(request.userAgent)) return "blocked-agent";
  if (request.clientId === null) return "allow";
  const limiter = isPollPath(request.pathname)
    ? limiters.poll
    : isExpensivePath(request.pathname)
      ? limiters.expensive
      : limiters.page;
  return limiter.allow(visitorKey(request.clientId), now) ? "allow" : "throttled";
}
