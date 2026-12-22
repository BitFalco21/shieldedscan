import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Every browser call to this site's own endpoints, as its file and the text of the call. */
const calls = ["src/lib", "src/features", "src/components"]
  .flatMap((dir) => readdirSync(dir, { recursive: true }).map((file) => `${dir}/${String(file)}`))
  .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__"))
  .flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/fetch\(\s*["`]\/api\/[\s\S]*?\n?\s*\)(?=;|\n)/g)].map(
      (m) => [file, m[0]] as const,
    ),
  );

describe("a poll is never answered from the browser's own cache", () => {
  it("finds the pollers", () => {
    expect(calls.length).toBeGreaterThanOrEqual(10);
  });

  it.each(calls)("%s", (_, call) => {
    expect(call).toContain('cache: "no-store"');
  });
});
