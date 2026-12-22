import { EDGE_CACHE_POLICIES, STATIC_PAGES } from "./edge-cache";

/**
 * The query a shared page is asked for with. A CDN keys its copy on the whole query string, so a
 * parameter the page does not read costs a render of a page that is already stored; the proxy sends
 * such a request to the same page without it.
 */

/** Added to a link by whoever shared it. Kept, so their link opens exactly as they wrote it. */
const REFERRAL_PARAM =
  /^(utm_\w+|ref|ref_src|ref_url|referrer|via|fbclid|gclid|gbraid|wbraid|dclid|gad_\w+|msclkid|twclid|ttclid|yclid|li_fat_id|igshid?|mc_[ce]id|_hs\w+|mkt_tok)$/;

/** The router's cache key, and what Cloudflare adds while it checks a browser. */
const INFRASTRUCTURE_PARAM = /^(_rsc|__cf_\w+)$/;

interface SharedPage {
  pattern: RegExp;
  params: ReadonlySet<string>;
}

const SHARED_PAGES: readonly SharedPage[] = [
  ...EDGE_CACHE_POLICIES.map(({ source, query, clientQuery = [] }) => ({
    pattern: new RegExp(`^${source.replace(/:\w+/g, "[^/]+")}$`),
    params: new Set([...query, ...clientQuery]),
  })),
  ...STATIC_PAGES.map((page) => ({ pattern: new RegExp(`^${page}$`), params: new Set<string>() })),
];

/**
 * The names in `search` that a shared page does not read, or none: for a page that is not shared,
 * and for a query that is already clean.
 */
export function unreadParams(pathname: string, search: URLSearchParams): string[] {
  const page = SHARED_PAGES.find(({ pattern }) => pattern.test(pathname));
  if (page === undefined) return [];
  return [...new Set(search.keys())].filter(
    (name) =>
      !page.params.has(name) && !REFERRAL_PARAM.test(name) && !INFRASTRUCTURE_PARAM.test(name),
  );
}
