/**
 * Where a request came from, as the hosting platform saw it. Used only in memory: as a rate-limit
 * key and inside the browser check's signature. Nothing here stores or logs it.
 *
 * On Netlify the trustworthy value is `Netlify.context.ip`, taken from the connection. The header
 * of the same meaning, `x-nf-client-connection-ip`, is removed before an edge function runs, and
 * `x-forwarded-for` starts with whatever the client chose to send. Elsewhere the header is read, so
 * a proxy in front has to set it and drop any a client sends.
 */

interface NetlifyGlobal {
  Netlify?: { context?: { ip?: string } | null };
}

const PLATFORM_HEADER = "x-nf-client-connection-ip";

/**
 * TEMPORARY, while Cloudflare still proxies the website: its requests reach us from Cloudflare's
 * addresses, so the connection address is not the visitor's. Anyone can send this header, so it
 * has to go as soon as the website's DNS no longer points at Cloudflare. Remove this function and
 * both of its callers (`src/proxy.ts`, `human-check.ts`).
 */
export function isBehindCloudflare(headers: Headers): boolean {
  return headers.has("cf-ray");
}

/**
 * The connecting address the platform reports, or null where it reports none. On Netlify only its
 * own value counts: a header of that name there would be one it failed to remove.
 */
export function connectionAddress(headers: Headers): string | null {
  const { Netlify } = globalThis as NetlifyGlobal;
  const address = Netlify ? Netlify.context?.ip : headers.get(PLATFORM_HEADER);
  return address?.trim() || null;
}

/**
 * The network an address belongs to: the address itself for IPv4, the first 64 bits for IPv6.
 *
 * One IPv6 connection owns a whole /64 and browsers change address within it daily, so anything
 * keyed on the full address would expire for readers and be free to dodge for a crawler.
 */
export function clientNetwork(address: string): string {
  const value = address.toLowerCase();
  if (!value.includes(":")) return value;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value);
  if (mapped) return mapped[1]!;
  const [head = "", tail] = value.split("%")[0]!.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
