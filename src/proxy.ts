import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { canonicalRedirectUrl } from "@/lib/canonical-host";
import { CRAWL_WINDOW_MS, crawlLimiters, crawlVerdict } from "@/lib/crawl-guard";
import { unreadParams } from "@/lib/page-query";
import { isOnion } from "@/lib/site";

/**
 * Edge proxy (Next 16's name for middleware): the canonical-host redirect, the crawl guard, an
 * optional private-preview password gate, then the clean query of a shared page.
 *
 * The gate is active only when `SITE_PASSWORD` is set, so local development, CI and e2e
 * run ungated. It uses HTTP Basic rather than a login page: no cookie, no client or server
 * state, no JavaScript. Any username is accepted; only the password is checked. It is a
 * "not yet public" gate, not an identity system.
 */

// ASCII only: header values are ByteStrings, and a non-latin1 character throws while
// building the response, turning every 401 into a 500.
const REALM = 'Basic realm="shieldedscan preview", charset="UTF-8"';

/** Compares without an early exit, so a wrong password cannot be found byte by byte. */
function constantTimeEquals(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i += 1) difference |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return difference === 0;
}

/**
 * Exported for tests: the whole decision, as a pure function of the header and the
 * expected password. `atob` rather than `Buffer` — middleware runs on the edge runtime.
 */
export function isAuthorized(authorizationHeader: string | null, password: string): boolean {
  if (!authorizationHeader?.startsWith("Basic ")) return false;

  let decoded: string;
  try {
    // `atob` yields one char per byte. Browsers send the credential UTF-8 encoded
    // (RFC 7617 `charset="UTF-8"`), so decode the bytes as UTF-8 or non-ASCII passwords fail.
    const binary = atob(authorizationHeader.slice("Basic ".length).trim());
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    decoded = new TextDecoder().decode(bytes);
  } catch {
    // Malformed base64 is a failed attempt, not a server error.
    return false;
  }

  // `user:pass`, where the password may itself contain colons.
  const separator = decoded.indexOf(":");
  if (separator === -1) return false;
  return constantTimeEquals(decoded.slice(separator + 1), password);
}

/** Counted per server process; see `lib/crawl-guard.ts` for what it remembers and why. */
const limiters = crawlLimiters();

/**
 * Netlify reports the client address in `x-nf-client-connection-ip`. Our own Caddy removes that
 * header and puts the visitor's address first in `x-forwarded-for`. Neither is stored anywhere but the limiter's
 * in-memory window. Absent both, the request is not limited.
 */
function clientId(request: NextRequest): string | null {
  // The e2e suite is one address making hundreds of requests a minute, and `next start`
  // supplies a forwarded-for header even on localhost. This knob disables only the
  // per-address throttle; the agent block still applies. Set by the e2e config and CI only.
  if (process.env.CRAWL_GUARD_DISABLED === "1") return null;
  // Over Tor there is no address to count by: everyone would share one allowance. The proxy in front
  // counts per Tor circuit instead (`server/Caddyfile.onion`).
  if (isOnion) return null;
  const nf = request.headers.get("x-nf-client-connection-ip");
  if (nf) return nf.trim();
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() || null;
  return null;
}

/**
 * The internal route a view query is served from, or null to serve the path as asked.
 *
 * `/shielded?view=shielded` is its own page at `/shielded/pools`. Netlify's CDN key ignores a
 * query parameter nobody names in `Netlify-Vary`, so a rewrite here, before the CDN, gives each
 * view its own cache entry without one. Any other value is the default (all-pools) view, as an
 * unknown filter is everywhere on this site.
 */
export function viewRewritePath(pathname: string, search: URLSearchParams): string | null {
  return pathname === "/shielded" && search.get("view") === "shielded" ? "/shielded/pools" : null;
}

/**
 * The same page without the parameters it does not read (`lib/page-query.ts`), or null. Never for a
 * flight request, whose URL is the router's own. Temporary, because a page may read a new parameter
 * one day and a browser remembers a permanent redirect.
 */
function cleanQueryRedirect(request: NextRequest): NextResponse | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (request.headers.has("rsc")) return null;
  const { pathname, searchParams } = request.nextUrl;
  const unread = unreadParams(pathname, searchParams);
  if (unread.length === 0) return null;
  const url = request.nextUrl.clone();
  for (const name of unread) url.searchParams.delete(name);
  return NextResponse.redirect(url, { status: 307, headers: { "Cache-Control": "no-store" } });
}

/**
 * Lets the request through, to the view it names. The query is kept whole, `_rsc` included, so
 * a flight request and the HTML for the same view never share a cache entry.
 */
function pass(request: NextRequest): NextResponse {
  const clean = cleanQueryRedirect(request);
  if (clean !== null) return clean;
  const target = viewRewritePath(request.nextUrl.pathname, request.nextUrl.searchParams);
  if (target === null) return NextResponse.next();
  const url = request.nextUrl.clone();
  url.pathname = target;
  return NextResponse.rewrite(url);
}

export function proxy(request: NextRequest): NextResponse {
  const canonical = canonicalRedirectUrl(request.nextUrl);
  if (canonical !== null) return NextResponse.redirect(canonical, 308);

  // The crawl guard runs before the password gate on every deployment: it exists to avoid paying for renders,
  // and a private preview is as billable as the public site.
  const verdict = crawlVerdict(
    {
      pathname: request.nextUrl.pathname,
      userAgent: request.headers.get("user-agent"),
      clientId: clientId(request),
    },
    limiters,
  );
  if (verdict === "blocked-agent") {
    return new NextResponse("Automated bulk crawling of this explorer is not permitted.", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }
  if (verdict === "throttled") {
    return new NextResponse("Too many requests from this address. Slow down and retry.", {
      status: 429,
      headers: {
        "Retry-After": String(Math.ceil(CRAWL_WINDOW_MS / 1000)),
        "Cache-Control": "no-store",
      },
    });
  }

  const password = process.env.SITE_PASSWORD;
  if (!password) return pass(request);

  if (isAuthorized(request.headers.get("authorization"), password)) {
    return pass(request);
  }

  return new NextResponse("Authentication required.", {
    status: 401,
    headers: {
      "WWW-Authenticate": REALM,
      // A gated page must never be cached by the CDN and handed to the next visitor.
      "Cache-Control": "no-store",
    },
  });
}

export const config = {
  /**
   * Pages, detail routes and `/api` — no static file.
   *
   * Every request matched here is counted against its visitor, so static files are left out: one
   * page loads dozens. Everything under `/api` is counted: a polling endpoint is
   * answered by the CDN when it can be, and what reaches here is a real read.
   */
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|fonts/|flags/|ecosystem/logos/|hero-city/|brand/|og.png|icon.png|icon-|apple-icon.png|donate-qr.svg|robots.txt|sitemap.xml).*)",
  ],
};
