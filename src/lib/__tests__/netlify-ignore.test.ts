import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, symlinkSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { affectsSite, decide } from "../../../scripts/netlify-ignore.mjs";

const SCRIPT = join(process.cwd(), "scripts/netlify-ignore.mjs");

describe("which files can change a page", () => {
  it.each([
    "src/app/page.tsx",
    "src/domain/netmap.ts",
    "src/fixtures/blocks.ts",
    "public/og.png",
    "netlify.toml",
    "netlify/functions/warm-cache.mjs",
    "next.config.ts",
    "package-lock.json",
    "a-new-directory/file.ts",
  ])("%s does", (path) => expect(affectsSite(path)).toBe(true));

  it.each([
    "server/index.ts",
    "server/Caddyfile",
    "e2e/links.spec.ts",
    "docs/x.md",
    "README.md",
    "src/lib/__tests__/format.test.ts",
    "src/data/chain/__fixtures__/block.json",
    "vitest.config.ts",
  ])("%s does not", (path) => expect(affectsSite(path)).toBe(false));
});

describe("the skip list against the code", () => {
  const ROOT = process.cwd();
  const sources = ["src", "netlify/functions"]
    .flatMap((dir) =>
      readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)),
    )
    .concat("next.config.ts")
    .filter((f) => /\.(?:tsx?|mjs|css)$/.test(f) && affectsSite(f));

  it("holds no file the site imports", () => {
    expect(sources.length).toBeGreaterThan(500);
    const skipped: string[] = [];
    for (const file of sources) {
      const text = readFileSync(join(ROOT, file), "utf8");
      for (const [, spec] of text.matchAll(
        /(?:from|import\(?|@import|@source)\s*["']([@.][^"']*)["']/g,
      )) {
        if (!spec) continue;
        const target = spec.startsWith("@/")
          ? join("src", spec.slice(2))
          : spec.startsWith(".")
            ? relative(ROOT, resolve(ROOT, dirname(file), spec))
            : null;
        if (target && !affectsSite(target)) skipped.push(`${file} -> ${target}`);
      }
    }
    expect(skipped).toEqual([]);
  });
});

describe("decide", () => {
  const site = ["server/index.ts", "src/app/page.tsx"];

  it("builds when there is nothing to compare with", () => {
    for (const isTestnet of [true, false]) {
      expect(decide({ changed: null, isTestnet, daysSinceBuilt: null }).build).toBe(true);
    }
  });

  it("skips both sites when no site file changed, however old the last build", () => {
    for (const isTestnet of [true, false]) {
      const input = { changed: ["server/index.ts"], isTestnet, daysSinceBuilt: 30 };
      expect(decide(input).build).toBe(false);
    }
  });

  it("builds mainnet on every site change and testnet once a week", () => {
    expect(decide({ changed: site, isTestnet: false, daysSinceBuilt: 0 }).build).toBe(true);
    expect(decide({ changed: site, isTestnet: true, daysSinceBuilt: 6.9 }).build).toBe(false);
    expect(decide({ changed: site, isTestnet: true, daysSinceBuilt: 7 }).build).toBe(true);
  });
});

describe("the command Netlify runs", () => {
  const run = (env: Record<string, string>) =>
    spawnSync(process.execPath, [SCRIPT], {
      env: { ...process.env, CACHED_COMMIT_REF: "", COMMIT_REF: "", ...env },
    });

  it("is the one netlify.toml names", () => {
    const toml = readFileSync(join(process.cwd(), "netlify.toml"), "utf8");
    expect(toml).toContain('ignore = "node ./scripts/netlify-ignore.mjs"');
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it("exits 0, which cancels, when nothing between two real commits touches the site", () => {
    const repo = mkdtempSync(join(tmpdir(), "netlify-ignore-"));
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        cwd: repo,
        encoding: "utf8",
      }).trim();
    git("init", "-q");
    const commit = (file: string) => {
      git(
        "update-index",
        "--add",
        "--cacheinfo",
        `100644,${git("hash-object", "-w", "-t", "blob", "/dev/null")},${file}`,
      );
      git("commit", "-q", "--no-verify", "-m", file);
      return git("rev-parse", "HEAD");
    };
    const [first, server, page] = [commit("a.ts"), commit("server/x.ts"), commit("src/x.ts")];
    const link = join(repo, "ignore.mjs");
    symlinkSync(SCRIPT, link);
    const status = (from: string, to: string, extra = {}) =>
      spawnSync(process.execPath, [link], {
        cwd: repo,
        env: { ...process.env, CACHED_COMMIT_REF: from, COMMIT_REF: to, ...extra },
      }).status;
    expect(status(first, server)).toBe(0);
    expect(status(first, page)).toBe(1);
    expect(status(first, page, { SITE_NAME: "shieldedscan-testnet" })).toBe(0);
  });

  it("exits 1, which builds, on a first build, a cacheless build and an unknown commit", () => {
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    expect(run({}).status).toBe(1);
    expect(run({ CACHED_COMMIT_REF: head, COMMIT_REF: head }).status).toBe(1);
    expect(run({ CACHED_COMMIT_REF: "0".repeat(40), COMMIT_REF: head }).status).toBe(1);
  });
});
