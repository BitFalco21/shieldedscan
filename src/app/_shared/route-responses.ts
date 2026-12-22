import { NextResponse } from "next/server";

/**
 * The CDN window for an endpoint a live page polls: five seconds, so the origin is asked at most
 * twelve times a minute per cache key however many readers poll. No `stale-while-revalidate`:
 * under it the request that triggers the refresh is the one served the stale copy.
 */
export const LIVE_POLL_CACHE_CONTROL = "public, s-maxage=5";

/**
 * A permanent redirect to the canonical spelling of a query, never cached. The Location is
 * relative, as every one here is: behind a proxy `request.url` names the server's own address, not
 * the site's domain.
 */
export function canonicalRedirect(pathAndQuery: string): NextResponse {
  return new NextResponse(null, {
    status: 308,
    headers: { Location: pathAndQuery, "Cache-Control": "no-store" },
  });
}

/** The answer of a mainnet-only endpoint on testnet, where the page it serves also 404s. */
export function testnetAbsent(): NextResponse {
  return NextResponse.json({ error: "not found" }, { status: 404 });
}

/**
 * For an endpoint that takes no parameters: a request with any is sent to the plain URL before a
 * read. The CDN keys on the query, so each made-up one would otherwise cost its own read.
 */
export function plainUrlRedirect(request: Request): NextResponse | null {
  const { pathname, search } = new URL(request.url);
  return search === "" ? null : canonicalRedirect(pathname);
}

/** The site's own static card, for a share image that has nothing of its own to state. */
export function siteCardRedirect(): NextResponse {
  return new NextResponse(null, {
    status: 302,
    headers: { Location: "/og.png", "Cache-Control": "no-store" },
  });
}
