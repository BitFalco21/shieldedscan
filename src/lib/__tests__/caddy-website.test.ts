import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** What the website's reverse proxy lets Cloudflare store. */

const caddyfile = readFileSync("server/Caddyfile", "utf8");
const start = caddyfile.indexOf("\n(behind_cloudflare) {");
const snippet = caddyfile.slice(start, caddyfile.indexOf("\n}\n", start));

/** The `Cloudflare-CDN-Cache-Control` a prerendered page gets from the block for `matcher`. */
const yearLong = (matcher: string) =>
  new RegExp(
    `\\n\\theader ${matcher} \\{\\s+match \\{\\s+header Cache-Control \\*s-maxage=31536000\\*\\s+\\}\\s+Cloudflare-CDN-Cache-Control "([^"]+)"`,
  ).exec(snippet)?.[1];

describe("the website's headers for Cloudflare", () => {
  it("stores a prerendered page for minutes, not the year it asks for", () => {
    expect(snippet).toMatch(/@document not query _rsc=\*\n/);
    expect(yearLong("@document")).toBe("public, max-age=300");
  });

  it("stores nothing at an address the router asks for data at", () => {
    // Without a header of its own the page's year-long one would apply.
    expect(snippet).toMatch(/@flight query _rsc=\*\n/);
    expect(yearLong("@flight")).toBe("no-store");
  });
});
