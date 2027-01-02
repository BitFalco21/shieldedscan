import { ECOSYSTEM_LINKS } from "@/domain/ecosystem-links.generated";

/**
 * Where a link in one of Zeno's answers may point, outside this site. One definition, read by the
 * server's answer sanitiser (`server/agent/guard.ts`) and by the page that renders the answer
 * (`features/agent/AnswerMarkdown.tsx`), so the two layers cannot disagree about a host.
 *
 * Exact strings only. A wildcard subdomain would let a lookalike through, and a whole GitHub
 * organisation would admit any repository a stranger can create a branch or an issue in.
 */
const HOSTS: ReadonlySet<string> = new Set([
  "shieldedscan.xyz",
  "www.shieldedscan.xyz",
  "api.shieldedscan.xyz",
  "testnet.shieldedscan.xyz",
  "z.cash",
  "zips.z.cash",
  // Project Tachyon's site, quoted by a committed reference entry.
  "tachyon.z.cash",
  "electriccoin.co",
]);

/**
 * GitHub repositories by `owner/repo`, with their default branch: Zcash's own, then the hub's source
 * and our public record of rebuilding it, both named by the attestation payload. Only the front page
 * and files on that branch: anyone can open an issue, and GitHub serves a fork's commits under the
 * original repository's address.
 */
const GITHUB_REPOS: ReadonlyMap<string, string> = new Map([
  ["zcash/zips", "main"],
  ["zcash/zcash", "master"],
  ["zcash/librustzcash", "main"],
  ["zcash/orchard", "main"],
  ["zcash/sapling-crypto", "main"],
  ["zcash/halo2", "main"],
  ["zcash/ironwood", "main"],
  ["ShieldedLabs/zero-indexer", "main"],
  ["BitFalco21/shieldedscan", "main"],
]);

/** The discussions a committed reference entry cites, each by its own address. */
const CITED_DISCUSSIONS: ReadonlySet<string> = new Set([
  "/zcash/zips/issues/1302",
  "/zcash/zips/pull/1499",
  "/zcash/zips/pull/1508",
  "/zcash/zips/pull/1629",
  "/zcash/zips/pull/1634",
  "/zcash/orchard/pull/605",
  "/zcash/orchard/pull/621",
  "/zcash/orchard/pull/622",
]);

/** Pages on hosts not otherwise linkable, each cited by a committed reference entry. */
const CITED_PAGES: ReadonlySet<string> = new Set(["https://zakura.com/announcements/hinoki/"]);

const withoutLastSlash = (url: URL) => `${url.hostname}${url.pathname.replace(/\/$/, "")}`;

/**
 * The addresses on /ecosystem, each reviewed by a person: that page of the host and no other. A
 * listed `www.` may be left out, which is how the page shows it; one may not be added.
 */
const LISTED_PROJECTS: ReadonlySet<string> = new Set(
  ECOSYSTEM_LINKS.map((href) => withoutLastSlash(new URL(href))).flatMap((address) => [
    address,
    address.replace(/^www\./, ""),
  ]),
);

/**
 * One page is allowed here, not its host: a query or a fragment could carry text out of the
 * conversation, and so could a character that only looks like a space. Read off the string, since an
 * empty "?" leaves no trace in a parsed URL.
 */
const NOTHING_ADDED = /^[\x21-\x7e]+$/;
const isExactPage = (href: string, url: URL) =>
  NOTHING_ADDED.test(href) &&
  !/[?#]/.test(href) &&
  (CITED_PAGES.has(url.href) || LISTED_PROJECTS.has(withoutLastSlash(url)));

/** Whether an absolute URL is one an answer may link: https, and an exact host, page or repository. */
export function isAllowedAnswerUrl(href: string): boolean {
  // Written in full: a browser reads `https:host` as a page of the site it is on.
  if (!/^https:\/\//i.test(href)) return false;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return false;
  if (url.port !== "") return false;
  if (HOSTS.has(url.hostname)) return true;
  if (isExactPage(href, url)) return true;
  if (url.hostname !== "github.com") return false;
  if (CITED_DISCUSSIONS.has(url.pathname)) return true;
  const path = /^\/([\w.-]+\/[\w.-]+)(?:\/|\/(?:tree|blob)\/([\w.-]+)(?:\/[\w.\-/]*)?)?$/.exec(
    url.pathname,
  );
  if (path === null) return false;
  const branch = GITHUB_REPOS.get(path[1]!);
  return branch !== undefined && (path[2] === undefined || path[2] === branch);
}
