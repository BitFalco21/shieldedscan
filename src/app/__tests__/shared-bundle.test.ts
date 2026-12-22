import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Whatever a browser component in the root layout imports is downloaded by every page. The domain
 * index re-exports every module of the domain, so one import from it there ships all of them.
 */
const SRC = join(process.cwd(), "src");
const LAYOUT = join(SRC, "app/layout.tsx");

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith("@/") && !spec.startsWith(".")) return null;
  const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : join(dirname(from), spec);
  return (
    [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(
      (path) => existsSync(path) && statSync(path).isFile(),
    ) ?? null
  );
}

/** Files imported for their values; a type-only import costs nothing at run time. */
function imports(file: string): string[] {
  const found = readFileSync(file, "utf8").matchAll(
    /^(?:import|export)\s+(?!type\b)([^;]*?)\s*from\s*["']([^"']+)["']/gm,
  );
  return [...found]
    .filter(([, names = ""]) => !/^\{(?:\s*type\s+[\w\s]+,?)+\s*\}$/.test(names))
    .flatMap(([, , spec = ""]) => resolve(file, spec) ?? []);
}

function reachable(start: string): Set<string> {
  const seen = new Set([start]);
  for (const file of seen) for (const next of imports(file)) seen.add(next);
  return seen;
}

describe("what every page downloads", () => {
  it("does not include the whole domain", () => {
    const browser = [...reachable(LAYOUT)].filter((file) =>
      /^["']use client["']/m.test(readFileSync(file, "utf8").slice(0, 300)),
    );
    expect(browser.length).toBeGreaterThan(5);
    const heavy = browser.filter((file) => reachable(file).has(join(SRC, "domain/index.ts")));
    expect(heavy.map((file) => relative(SRC, file))).toEqual([]);
  });
});
