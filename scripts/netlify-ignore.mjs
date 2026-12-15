/**
 * Netlify's `ignore` command: exit 0 cancels the build, exit 1 runs it. Every production deploy is
 * billed, and one push to `main` builds both sites, so a build that cannot change a page is waste.
 *
 *  - Neither site builds when only files outside the site changed (server, tests, docs).
 *  - The testnet site builds on a push at most about once a week.
 *
 * A build without cache always runs, so "clear cache and deploy" forces one: to bring testnet up
 * to date sooner, and on either site after an environment variable changes.
 *
 * Anything unclear builds: an unknown commit or a failed `git` must never leave a site stale.
 * Runs on Netlify's Node 18 with no dependencies installed.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Paths that cannot change what `next build` emits. `netlify-ignore.test.ts` fails if the site
 * starts importing one. A new top-level directory builds until it is listed here.
 */
const NOT_THE_SITE = [
  /^(?:server|selfhost|e2e|docs|brand|scripts|\.github|\.githooks)\//,
  /^[^/]+\.md$/,
  /(?:^|\/)__(?:tests|fixtures)__\//,
  /\.test\.tsx?$/,
  /^(?:vitest|playwright)\.[^/]+$/,
];

export const TESTNET_MIN_DAYS = 7;

/** @param {string} path */
export function affectsSite(path) {
  return !NOT_THE_SITE.some((pattern) => pattern.test(path));
}

/**
 * @param {{ changed: string[] | null, isTestnet: boolean, daysSinceBuilt: number | null }} input
 *   `changed` is null when the last built commit is unknown or is this same commit.
 * @returns {{ build: boolean, reason: string }}
 */
export function decide({ changed, isTestnet, daysSinceBuilt }) {
  if (changed === null) return { build: true, reason: "no earlier build to compare with" };
  const site = changed.filter(affectsSite);
  if (site.length === 0) return { build: false, reason: "no site file changed" };
  if (isTestnet && daysSinceBuilt !== null && daysSinceBuilt < TESTNET_MIN_DAYS) {
    return { build: false, reason: "testnet last built from a commit under a week older" };
  }
  return { build: true, reason: `${site.length} site file(s) changed, first: ${site[0]}` };
}

/** @param {string[]} args */
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function main() {
  const {
    CACHED_COMMIT_REF: built,
    COMMIT_REF: head,
    NEXT_PUBLIC_NETWORK,
    SITE_NAME,
  } = process.env;
  const isTestnet = NEXT_PUBLIC_NETWORK === "testnet" || SITE_NAME === "shieldedscan-testnet";
  /** @type {string[] | null} */
  let changed = null;
  /** @type {number | null} */
  let daysSinceBuilt = null;
  // Netlify sets the two equal when a build runs without cache.
  if (built && head && built !== head) {
    try {
      changed = git("diff", "--name-only", "--no-renames", built, head).split("\n").filter(Boolean);
      daysSinceBuilt =
        (Date.now() / 1000 - Number(git("log", "-1", "--format=%ct", built))) / 86_400;
    } catch (error) {
      changed = null;
      console.log(`netlify-ignore: could not compare commits: ${String(error)}`);
    }
  }
  const { build, reason } = decide({ changed, isTestnet, daysSinceBuilt });
  const age = daysSinceBuilt === null ? "" : `, ${daysSinceBuilt.toFixed(1)} days old`;
  console.log(
    `netlify-ignore: ${build ? "building" : "skipping"} ${isTestnet ? "testnet" : "mainnet"}, ` +
      `${reason} (last built ${built?.slice(0, 7) || "unknown"}${age}, now ${head?.slice(0, 7) || "unknown"})`,
  );
  process.exit(build ? 1 : 0);
}

// Real paths on both sides: a symlinked checkout must not make the command do nothing, because
// doing nothing exits 0, and 0 cancels the build.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  main();
}
