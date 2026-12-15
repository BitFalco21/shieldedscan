import { siteUrl } from "./site";

/**
 * The hosting platform's own addresses for the production sites. They serve the same pages as the
 * real domains but skip the bot protection in front of them, so the proxy sends every request for
 * one to the canonical origin before anything renders.
 *
 * Exact names, never a `.netlify.app` suffix: a single deploy's permalink
 * (`<deploy id>--shieldedscan.netlify.app`) has to keep answering, because that is how a deploy is
 * checked.
 */
const PLATFORM_HOSTS: ReadonlySet<string> = new Set([
  "shieldedscan.netlify.app",
  "main--shieldedscan.netlify.app",
  "shieldedscan-testnet.netlify.app",
  "main--shieldedscan-testnet.netlify.app",
]);

/** The same page on the canonical origin, or null when the request is already somewhere valid. */
export function canonicalRedirectUrl(
  url: Pick<URL, "hostname" | "pathname" | "search">,
  canonicalOrigin: string = siteUrl,
): string | null {
  if (!PLATFORM_HOSTS.has(url.hostname.toLowerCase())) return null;
  // Assigned rather than resolved: `new URL("//other.example", origin)` would leave the origin.
  const target = new URL(canonicalOrigin);
  // Never to itself: browsers cache a 308, so a loop would outlive the mistake that caused it.
  if (target.hostname === url.hostname) return null;
  target.pathname = url.pathname;
  target.search = url.search;
  return target.toString();
}
