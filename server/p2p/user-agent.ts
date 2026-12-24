/**
 * Turns a peer's self-reported user agent into a client name and version.
 *
 * The wire convention (inherited from Bitcoin's BIP 14) is `/Name:version/`, stackable
 * (`/MagicBean:6.2.0/GUI:1.0/`) with the outermost software last. The string is self-reported
 * and freely forgeable, so everything derived here is a claim about the peer, and every page
 * rendering it must say so.
 */

export interface ClientId {
  /** Display name; `null` when the peer sent no parseable agent — "Unidentified", never a guess. */
  client: string | null;
  version: string | null;
}

/** zcashd announces as MagicBean — its historical codename — so the wire name is mapped to
 * the name a reader knows. Everything else keeps the name the peer chose for itself, if it has a name's shape. */
const WIRE_NAMES: ReadonlyMap<string, string> = new Map([
  ["magicbean", "zcashd"],
  ["zebra", "Zebra"],
  ["zakura", "Zakura"],
]);

/**
 * What a peer's software may be called on the wire: one word of at most 24 characters, letters
 * first, then letters, digits, `_` and `-`. No dot and no colon, so a peer naming itself
 * `/1.2.3.4:x/` or `/a.onion:1/` cannot put an address on a page (the adapter's address guard
 * would refuse the whole payload) and a name cannot carry a link; no space, so it cannot carry a
 * sentence to a reader or to the agent that quotes it.
 */
export const CLIENT_SHAPE = /^[A-Za-z][A-Za-z0-9_-]{0,23}$/;
/**
 * A release as a release is written: at most two suffixes, each one word and an optional number
 * (`-rc2`, `-beta.3`, `-rc2-modified`), so it cannot carry an address or a host name; anything else
 * is dropped.
 */
export const VERSION_SHAPE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[A-Za-z0-9]{1,12}(?:\.\d{1,4})?){0,2}$/;
/** The name a peer's agent is counted under when it names itself in no shape we publish. */
export const PEER_OTHER_CLIENT = "Other";

export function classifyUserAgent(userAgent: string | null): ClientId {
  if (!userAgent) return { client: null, version: null };
  const segments = userAgent.split("/").filter((s) => s.trim().length > 0);
  const last = segments[segments.length - 1];
  if (!last) return { client: null, version: null };
  const colon = last.indexOf(":");
  const rawName = (colon === -1 ? last : last.slice(0, colon)).trim();
  const rawVersion = colon === -1 ? null : last.slice(colon + 1).trim() || null;
  if (rawName.length === 0) return { client: null, version: null };
  const version = rawVersion !== null && VERSION_SHAPE.test(rawVersion) ? rawVersion : null;
  if (/seeder/i.test(rawName)) return { client: "Seeder", version };
  if (!CLIENT_SHAPE.test(rawName)) return { client: PEER_OTHER_CLIENT, version: null };
  return { client: WIRE_NAMES.get(rawName.toLowerCase()) ?? rawName, version };
}
