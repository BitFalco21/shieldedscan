import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIFETIME_SEC } from "../stream/clients";
import { V1_STREAM_LIMITS, V1_TESTNET_LIMITS } from "../v1/descriptor";
import { V1_UNSPENT_REGEXP } from "../v1/unspent";

/**
 * Which container answers which path on the API host. The rate-limit tests read the zones; this
 * reads the routing, which nothing else checked: the public surface goes to its own replica
 * (`api-role.ts`), the agent to its own container, and everything else to the primary, whose
 * `/chain/*` the site reads.
 */

const caddyfile = readFileSync("server/Caddyfile", "utf8");

/** One site block's body, by its first host. */
function block(host: string): string {
  const start = caddyfile.indexOf(`\n${host}`);
  expect(start).toBeGreaterThan(-1);
  const open = caddyfile.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < caddyfile.length; i += 1) {
    if (caddyfile[i] === "{") depth += 1;
    if (caddyfile[i] === "}") depth -= 1;
    if (depth === 0) return caddyfile.slice(open + 1, i);
  }
  throw new Error(`unterminated block for ${host}`);
}

/** The block's `reverse_proxy` directives at its top level, in file order. */
function proxies(body: string): Array<{ matcher: string | null; upstream: string }> {
  return [...body.matchAll(/^\treverse_proxy (?:(@\S+) )?(\S+) \{$/gm)].map((m) => ({
    matcher: m[1] ?? null,
    upstream: m[2]!,
  }));
}

describe("the API host's routing", () => {
  const api = block("api.shieldedscan.xyz");

  it("sends the public surface to its replica, the agent to its own, and the rest to the primary", () => {
    expect(proxies(api)).toEqual([
      { matcher: "@agent", upstream: "explorer-api-agent:8080" },
      // Before `@v1`, which matches its path too.
      { matcher: "@v1_stream", upstream: "explorer-stream:8080" },
      { matcher: "@v1", upstream: "explorer-api-public:8080" },
      { matcher: "@mcp", upstream: "explorer-api-public:8080" },
      // Last, so it takes only what nothing above matched: the site's private reads.
      { matcher: null, upstream: "explorer-api:8080" },
    ]);
  });

  it("routes on the same matchers the rate limits key on, each the whole of its surface", () => {
    expect(api).toMatch(/^\t@v1 path \/v1 \/v1\/\*$/m);
    expect(api).toMatch(/^\t@mcp path \/mcp \/mcp\/\*$/m);
    expect(api).toMatch(/^\t@v1_stream path \/v1\/stream \/v1\/stream\/$/m);
    expect(api).not.toMatch(/@partner/);
  });

  it("refuses a path Caddy and the API would read differently, on both API hosts", () => {
    for (const host of ["api.shieldedscan.xyz", "api-testnet.shieldedscan.xyz"]) {
      expect(block(host)).toMatch(/^\timport one_reading_of_the_path$/m);
    }
    const source = /@ambiguous_path vars_regexp \{http\.request\.uri\} `\(\?i\)(.+)`/.exec(
      caddyfile,
    )?.[1];
    const ambiguous = new RegExp(source!, "i");
    for (const path of [
      "/a%2Fb/../v1/blocks/1",
      "/v1/analytics/a%2fb/../activity",
      "/x%5cy/v1",
      "/a\\..\\v1/blocks",
      "/v1/%2E%2e/chain/info",
      "/v1/.",
      "/v1/..?limit=1",
      "a:http://x/v1/blocks/1",
    ]) {
      expect(ambiguous.test(path), path).toBe(true);
    }
    for (const path of [
      "/v1/blocks/3500000",
      "/v1/crosschain/transfers/a.b_c-d",
      "/v1/transactions?before=a%2Fb/../c",
      "/.well-known/oauth-protected-resource",
      "/chain/zns/name/zenith",
    ]) {
      expect(ambiguous.test(path), path).toBe(false);
    }
  });

  it("lets the console read how long a limited reader must wait", () => {
    const limited = api.slice(api.indexOf("handle_errors 429 {"));
    expect(limited).toMatch(/^\t\theader Access-Control-Expose-Headers "Retry-After"$/m);
  });

  it("waits for an API container being replaced, and never sends one request twice", () => {
    const wait = block("(wait_for_upstream)");
    expect(wait).toMatch(/^\tlb_try_duration 5s\n\tlb_try_interval 250ms$/m);
    expect(wait).toMatch(/lb_retry_match \{\s*expression false\s*\}/);
    for (const host of ["api.shieldedscan.xyz", "api-testnet.shieldedscan.xyz"]) {
      const body = block(host);
      const waiting = body.match(/reverse_proxy [^{\n]*\{\n\t\timport wait_for_upstream\n[^}]*\}/g);
      expect(waiting).toHaveLength(proxies(body).length);
    }
  });

  it("keeps open WebSockets through a reload for as long as the stream lets them live", () => {
    for (const file of ["server/Caddyfile", "server/Caddyfile.onion"]) {
      const streams = [
        ...readFileSync(file, "utf8").matchAll(
          /^\treverse_proxy @\w*v1_stream\w* [^{\n]*\{\n([^}]*)\}/gm,
        ),
      ];
      expect(streams, file).toHaveLength(file.endsWith("onion") ? 1 : 2);
      for (const [, body] of streams) {
        const minutes = Number(/^\t\tstream_close_delay (\d+)m$/m.exec(body!)?.[1]);
        expect(minutes * 60, file).toBeGreaterThan(LIFETIME_SEC[1]);
      }
    }
  });

  it("limits /v1 on testnet as its descriptor says, in zones mainnet does not share", () => {
    const testnet = block("api-testnet.shieldedscan.xyz");
    const zones = (body: string) =>
      new Map(
        [...body.matchAll(/zone (\w+) \{\s+key \S+\s+events (\d+)\s+window (\S+)/g)].map((m) => [
          m[1]!,
          { events: Number(m[2]), windowSeconds: m[3] === "1s" ? 1 : 60 },
        ]),
      );
    const here = zones(testnet);
    const { blockList, unspentOutputs, ...all } = V1_TESTNET_LIMITS;
    expect(here.get("v1_testnet_burst")).toEqual(all.perIpBurst);
    expect(here.get("v1_testnet_ip")).toEqual(all.perIpSustained);
    expect(here.get("v1_testnet_global")).toEqual(all.globalCeiling);
    expect(here.get("v1_blocks_testnet_burst")).toEqual(blockList.perIpBurst);
    expect(here.get("v1_blocks_testnet_ip")).toEqual(blockList.perIpSustained);
    expect(here.get("v1_blocks_testnet_global")).toEqual(blockList.globalCeiling);
    expect(here.get("v1_address_unspent_testnet_burst")).toEqual(unspentOutputs.perIpBurst);
    expect(here.get("v1_address_unspent_testnet_ip")).toEqual(unspentOutputs.perIpSustained);
    expect(here.get("v1_address_unspent_testnet_global")).toEqual(unspentOutputs.globalCeiling);
    expect(testnet).toContain(`@v1_address_unspent_testnet path_regexp ${V1_UNSPENT_REGEXP}\n`);
    expect(here.get("v1_stream_testnet_ip")).toEqual(V1_STREAM_LIMITS.perIpSustained);
    expect(here.get("v1_stream_testnet_global")).toEqual(V1_STREAM_LIMITS.globalCeiling);
    const mainnet = zones(block("api.shieldedscan.xyz"));
    for (const name of here.keys()) expect(mainnet.has(name), name).toBe(false);
    // The stream reconnects all at once, more than the general ceiling lets through.
    expect(testnet).toMatch(/@v1_testnet \{\s*path \/v1 \/v1\/\*\s*not path \/v1\/stream /);
    // The 20 a minute of the private paths must not hold a public caller back, nor a refusal hide.
    expect(testnet).toMatch(/@unauthenticated_testnet \{[^}]*not path \/v1 \/v1\/\*/);
    expect(testnet).toMatch(/handle_errors 429 \{[^}]*Access-Control-Allow-Origin "\*"/);
  });

  it("leaves the testnet host on its own API and stream alone", () => {
    expect(proxies(block("api-testnet.shieldedscan.xyz"))).toEqual([
      { matcher: "@v1_stream_testnet", upstream: "explorer-stream-testnet:8080" },
      { matcher: null, upstream: "explorer-api-testnet:8080" },
    ]);
  });
});

describe("the websites", () => {
  it.each(["shieldedscan.xyz {", "www.shieldedscan.xyz {", "testnet.shieldedscan.xyz {"])(
    "%s answers only Cloudflare",
    (host) => {
      expect(block(host)).toMatch(/^\timport behind_cloudflare$/m);
      expect(block("(behind_cloudflare)")).toMatch(/^\t\tabort @not_cloudflare$/m);
      expect(block("(behind_cloudflare)")).toMatch(/output discard/);
    },
  );

  it("never lets a visitor name their own address, or a failure be cached", () => {
    for (const host of ["shieldedscan.xyz {", "testnet.shieldedscan.xyz {"])
      expect(block(host)).toMatch(/^\t\timport visitor_address$/m);
    expect(block("(visitor_address)")).toContain("header_up -X-Nf-Client-Connection-Ip");
    expect(block("(visitor_address)")).toContain(
      "header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}",
    );
    // Every status but a good page: a refused crawler's 403 must not reach readers from the cache.
    expect(block("(behind_cloudflare)")).toMatch(
      /status 3xx 4xx 5xx\s*\}\s*-Cloudflare-CDN-Cache-Control/,
    );
  });

  it("sends the bare domain to two copies and www to the bare domain", () => {
    expect(block("shieldedscan.xyz {")).toContain("explorer-web-1:3000 explorer-web-2:3000 {");
    expect(block("www.shieldedscan.xyz {")).toContain(
      "redir https://shieldedscan.xyz{uri} permanent",
    );
  });
});

describe("the rate limits", () => {
  /** Every `rate_limit` in the file, in order, with the key of each zone it holds. */
  const limits = [...caddyfile.matchAll(/^\trate_limit (@\S+) \{\n([\s\S]*?)^\t\}$/gm)].map(
    (m) => ({
      matcher: m[1]!,
      body: m[2]!,
      keys: [...m[2]!.matchAll(/^\t\t\tkey (\S+)$/gm)].map((k) => k[1]!),
    }),
  );
  const PER_CALLER = "{remote_host}";

  it("never lets one caller's refused requests use up the ceiling over everyone", () => {
    expect(limits.length).toBeGreaterThan(10);
    expect(limits).toHaveLength(caddyfile.match(/^\s*rate_limit\b/gm)!.length);
    // In one block the wider zone counts a request before the narrower one refuses it.
    for (const { matcher, keys } of limits) {
      expect(keys.length, matcher).toBeGreaterThan(0);
      expect(new Set(keys.map((k) => k === PER_CALLER)).size, `${matcher}: ${keys}`).toBe(1);
    }
    for (const [i, { matcher, keys }] of limits.entries()) {
      if (keys[0] === PER_CALLER) continue;
      const before = limits.slice(0, i).filter((l) => l.keys[0] === PER_CALLER);
      // `/mcp` splits its callers in two groups, which together are the whole of `@mcp`.
      const groups = matcher === "@mcp" ? ["@mcp_direct", "@mcp_connector"] : [matcher];
      expect(
        before.map((l) => l.matcher),
        `${matcher}'s ceiling comes before its limit per caller`,
      ).toEqual(expect.arrayContaining(groups));
    }
  });

  it("counts every name lookup, whatever headers it carries", () => {
    const api = block("api.shieldedscan.xyz");
    // A matcher on one line holds a path and nothing else, so no header can step around it.
    expect(api).toMatch(/^\t@v1_names path \/v1\/names\/\*$/m);
    const zones = limits.filter((l) => l.matcher === "@v1_names");
    expect(zones.map((z) => z.keys)).toEqual([[PER_CALLER, PER_CALLER], ["v1_names"]]);
  });

  it("keeps no metrics, which would remember every caller's address until a restart", () => {
    expect(caddyfile).toMatch(/^\(no_key_metrics\) \{\n\tdisable_metrics\n\}$/m);
    for (const { matcher, body } of limits)
      expect(body, matcher).toMatch(/^\t\timport no_key_metrics$/m);
  });
});

describe("the listener", () => {
  it("offers only the protocols whose ports are published", () => {
    expect(caddyfile).toMatch(/^\tservers \{\n\t\tprotocols h1 h2\n\t\}$/m);
  });
});

describe("the runtime log", () => {
  it("drops every logger that writes a visitor's address", () => {
    const exclude = /^\t\texclude (.+)$/m.exec(caddyfile)?.[1]?.split(" ") ?? [];
    expect(exclude).toEqual(
      expect.arrayContaining([
        "http.handlers.rate_limit",
        "http.handlers.reverse_proxy",
        "http.log.access",
        "http.log.error",
        "http.stdlib",
      ]),
    );
  });
});
