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

/** GitHub repositories, as `owner/repo`: Zcash's own, the ones the reference set and docs name. */
const GITHUB_REPOS: ReadonlySet<string> = new Set([
  "zcash/zips",
  "zcash/zcash",
  "zcash/librustzcash",
  "zcash/orchard",
  "zcash/sapling-crypto",
  "zcash/halo2",
  "zcash/ironwood",
]);

/**
 * The hub's source and our public record of rebuilding it, both named by the attestation payload.
 * Only the front page and files on `main`: anyone can open an issue, and GitHub serves a fork's
 * commits under the original repository's address.
 */
const MAIN_BRANCH_ONLY =
  /^\/(?:ShieldedLabs\/zero-indexer|BitFalco21\/shieldedscan)(?:\/|\/(?:tree|blob)\/main(?:\/[\w.\-/]*)?)?$/;

/** Whether an absolute URL is one an answer may link: https, and an exact host or repository. */
export function isAllowedAnswerUrl(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return false;
  if (url.port !== "") return false;
  if (HOSTS.has(url.hostname)) return true;
  if (url.hostname !== "github.com") return false;
  if (MAIN_BRANCH_ONLY.test(url.pathname)) return true;
  const [, owner, repo] = url.pathname.split("/");
  return owner !== undefined && repo !== undefined && GITHUB_REPOS.has(`${owner}/${repo}`);
}
