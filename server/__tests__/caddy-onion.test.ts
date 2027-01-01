import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ONION_API_URL, ONION_HOST, ONION_SITE_URL } from "@/lib/onion";
import { API_RATE_LIMITS } from "@/api-catalogue";
import { isTorCircuit } from "../mcp-limits";
import { V1_EXPENSIVE_LIMITS, V1_STREAM_LIMITS, V1_TOR_CEILINGS } from "../v1/descriptor";

/** What the onion address serves, to whom, and how much of it. */

const onion = readFileSync("server/Caddyfile.onion", "utf8");
const main = readFileSync("server/Caddyfile", "utf8");
const torrc = readFileSync("server/torrc", "utf8");

/** A top-level block's body: a site by its address or a snippet by its name. */
function block(file: string, head: string): string {
  const start = file.indexOf(`\n${head} {\n`);
  expect(start, head).toBeGreaterThan(-1);
  return file.slice(start + head.length + 4, file.indexOf("\n}\n", start) + 1);
}

const site = block(onion, ONION_SITE_URL);
const api = block(onion, ONION_API_URL);

const limitsOf = (body: string) =>
  [...body.matchAll(/^\trate_limit (@\S+) \{\n([\s\S]*?)^\t\}$/gm)].map((m) => ({
    matcher: m[1]!,
    body: m[2]!,
    keys: [...m[2]!.matchAll(/^\t\t\tkey (\S+)$/gm)].map((k) => k[1]!),
  }));

const zone = (file: string, name: string) => {
  const m = new RegExp(`zone ${name} \\{\\s+key \\S+\\s+events (\\d+)\\s+window (\\S+)`).exec(file);
  if (!m) throw new Error(`zone ${name} not found`);
  return { events: Number(m[1]), window: m[2] };
};

const matcher = (body: string, name: string) =>
  new RegExp(`^\\t@${name} (.+)$`, "m").exec(body)?.[1];

describe("who may speak to it", () => {
  it("believes a circuit's number only from the Tor container, and drops everyone without one", () => {
    expect(onion).toMatch(/^\t\t\t\tallow 172\.31\.250\.0\/24$/m);
    expect(onion).toMatch(/^\t\t\t\tfallback_policy ignore$/m);
    // In a `route`: a bare `abort` would run after a `handle`, and later than a reader expects.
    expect(block(onion, "(only_tor)")).toMatch(
      /@not_tor not remote_ip fc00:dead:beef:4dad::\/96\n\troute \{\n\t\tabort @not_tor\n\t\}/,
    );
    for (const body of [site, api]) expect(body).toMatch(/^\timport only_tor$/m);
    expect(block(onion, "http://:80")).toMatch(/^\tabort$/m);
    // Tor sends to an address inside the one network that is believed.
    expect(torrc).toMatch(/^HiddenServicePort 80 172\.31\.250\.2:80$/m);
    expect(torrc).toMatch(/^HiddenServiceExportCircuitID haproxy$/m);
  });

  it("writes no visitor to a log or a metric", () => {
    const excluded = /^\t\texclude (.+)$/m.exec(main)?.[1];
    expect(onion).toContain(`\t\texclude ${excluded}\n`);
    expect(block(onion, "(only_tor)")).toMatch(/log \{\n\t\toutput discard/);
    for (const { matcher: m, body } of [...limitsOf(site), ...limitsOf(api)])
      expect(body, m).toMatch(/^\t\timport no_key_metrics$/m);
    expect(block(onion, "(no_key_metrics)")).toBe("\tdisable_metrics\n");
  });

  it("asks for no certificate", () => {
    expect(onion).toMatch(/^\tauto_https off$/m);
  });
});

describe("what it serves", () => {
  const upstreams = (body: string) =>
    [...body.matchAll(/^\treverse_proxy (?:(@\S+) )?(\S+) \{$/gm)].map((m) => [m[1], m[2]]);

  it("serves the site from its own copy, and of the API only what needs no token", () => {
    expect(upstreams(site)).toEqual([[undefined, "explorer-web-onion:3000"]]);
    expect(upstreams(api)).toEqual([
      ["@tor_v1_stream", "explorer-stream:8080"],
      ["@tor_v1", "explorer-api-public:8080"],
      ["@tor_mcp", "explorer-api-public:8080"],
    ]);
    expect(matcher(api, "tor_v1")).toBe("path /v1 /v1/*");
    expect(matcher(api, "tor_mcp")).toBe("path /mcp /mcp/*");
    expect(matcher(api, "tor_elsewhere")).toBe("not path /v1 /v1/* /mcp /mcp/*");
  });

  it("reads a path and waits for an upstream exactly as the public host does", () => {
    for (const name of ["(one_reading_of_the_path)", "(wait_for_upstream)"])
      expect(block(onion, name)).toBe(block(main, name));
    expect(block(onion, "(only_tor)")).toMatch(/^\timport one_reading_of_the_path$/m);
  });
});

describe("its limits", () => {
  it("put a ceiling over everyone after every limit per circuit, never in the same block", () => {
    for (const limits of [limitsOf(site), limitsOf(api)]) {
      expect(limits.length).toBeGreaterThan(0);
      expect(limits.length % 2).toBe(0);
      for (let i = 0; i < limits.length; i += 2) {
        const [perCircuit, ceiling] = [limits[i]!, limits[i + 1]!];
        expect(new Set(perCircuit.keys)).toEqual(new Set(["{remote_host}"]));
        expect(ceiling.keys).toEqual([ceiling.matcher.slice(1)]);
        expect(ceiling.matcher).toBe(perCircuit.matcher);
      }
    }
  });

  it("cover every request to the site, each counted once", () => {
    const files = matcher(site, "tor_static")!;
    const polls = matcher(site, "tor_polls")!;
    expect(site).toContain(`\t@tor_pages {\n\t\tnot ${files}\n\t\tnot ${polls}\n\t}`);
    // By exact name or whole folder: `*.png` would let a page's own address choose the looser limit.
    for (const path of files.replace(/^path /, "").split(" "))
      expect(path).toMatch(/^\/[^*]+(\/\*)?$/);
  });

  it("call static what the site's own proxy calls static, and a poll what the site polls", () => {
    const files = matcher(site, "tor_static")!
      .replace(/^path /, "")
      .split(" ");
    const uncounted = /"\/\(\(\?!(.+?)\)\.\*\)"/.exec(readFileSync("src/proxy.ts", "utf8"))![1]!;
    for (const start of uncounted.split("|").filter((s) => s !== "_next/image"))
      expect(
        files.some((f) => f.startsWith(`/${start}`)),
        start,
      ).toBe(true);
    for (const f of files)
      expect(
        uncounted.split("|").some((s) => f.startsWith(`/${s}`)),
        f,
      ).toBe(true);
    for (const poll of matcher(site, "tor_polls")!
      .replace(/^path /, "")
      .split(" "))
      expect(existsSync(`src/app${poll.replace("/*", "")}`), poll).toBe(true);
  });

  it("allow a circuit on the API what the public host allows an address", () => {
    for (const [tor, open] of [
      ["tor_v1_circuit", "v1_ip"],
      ["tor_v1_burst", "v1_burst"],
      ["tor_v1_analytics_circuit", "v1_analytics_ip"],
      ["tor_v1_analytics_burst", "v1_analytics_burst"],
      ["tor_v1_blocks_circuit", "v1_blocks_ip"],
      ["tor_v1_blocks_burst", "v1_blocks_burst"],
      ["tor_v1_address_circuit", "v1_address_ip"],
      ["tor_v1_address_burst", "v1_address_burst"],
      ["tor_v1_address_export_circuit", "v1_address_export_ip"],
      ["tor_v1_address_export_burst", "v1_address_export_burst"],
      ["tor_v1_address_unspent_circuit", "v1_address_unspent_ip"],
      ["tor_v1_address_unspent_burst", "v1_address_unspent_burst"],
      ["tor_v1_names_circuit", "v1_names_ip"],
      ["tor_v1_names_burst", "v1_names_burst"],
      ["tor_v1_stream_circuit", "v1_stream_ip"],
      ["tor_mcp_circuit", "mcp_ip"],
      ["tor_mcp_burst", "mcp_burst"],
    ] as const)
      expect(zone(onion, tor), tor).toEqual(zone(main, open));
    for (const [tor, open] of [
      ["tor_v1_analytics", "v1_analytics"],
      ["tor_v1_blocks", "v1_block_list"],
      ["tor_v1_address", "v1_address"],
      ["tor_v1_address_export", "v1_address_export"],
      ["tor_v1_address_unspent", "v1_address_unspent"],
      ["tor_v1_names", "v1_names"],
      ["tor_v1_stream", "v1_stream"],
    ] as const)
      expect(matcher(api, tor), tor).toBe(matcher(main, open));
  });

  it("have the ceilings the descriptor and the reference state, all below the public ones", () => {
    const ceilings = {
      general: zone(onion, "tor_v1_global"),
      windowedAnalytics: zone(onion, "tor_v1_analytics_global"),
      blockList: zone(onion, "tor_v1_blocks_global"),
      addressWindows: zone(onion, "tor_v1_address_global"),
      addressExport: zone(onion, "tor_v1_address_export_global"),
      unspentOutputs: zone(onion, "tor_v1_address_unspent_global"),
      nameLookups: zone(onion, "tor_v1_names_global"),
      mcp: zone(onion, "tor_mcp_global"),
      stream: zone(onion, "tor_v1_stream_global"),
    };
    for (const [group, { events, window }] of Object.entries(ceilings)) {
      expect(events, group).toBe(V1_TOR_CEILINGS[group as keyof typeof V1_TOR_CEILINGS]);
      expect(window, group).toBe("1m");
    }
    for (const [group, limits] of Object.entries(V1_EXPENSIVE_LIMITS))
      expect(V1_TOR_CEILINGS[group as keyof typeof V1_EXPENSIVE_LIMITS], group).toBeLessThan(
        limits.globalCeiling.events / 2,
      );
    const row = API_RATE_LIMITS.find((r) => r.scope === "Over Tor, all callers")!;
    expect(row.limit).toBe(`${V1_TOR_CEILINGS.general} requests`);
    const {
      windowedAnalytics,
      blockList,
      addressWindows,
      addressExport,
      unspentOutputs,
      nameLookups,
      mcp,
      stream,
    } = V1_TOR_CEILINGS;
    expect(row.note.match(/\d+/g)!.map(Number)).toEqual([
      windowedAnalytics,
      blockList,
      addressWindows,
      addressExport,
      unspentOutputs,
      nameLookups,
      mcp,
      stream,
    ]);
    expect(V1_TOR_CEILINGS.stream).toBeLessThan(V1_STREAM_LIMITS.globalCeiling.events / 2);
  });

  it("recognise a Tor circuit's address and nothing else", () => {
    expect(isTorCircuit("fc00:dead:beef:4dad::1:2")).toBe(true);
    for (const other of ["203.0.113.7", "2001:db8::1", "160.79.104.9", "unknown"])
      expect(isTorCircuit(other), other).toBe(false);
  });
});

describe("the address", () => {
  it("is one well-formed version 3 address, the same wherever it is written", () => {
    expect(ONION_HOST).toMatch(/^[a-z2-7]{55}d\.onion$/);
    expect(readFileSync("README.md", "utf8")).toContain(ONION_HOST);
    const named = new Set([onion, main].flatMap((f) => f.match(/[a-z2-7]{56}\.onion/g) ?? []));
    expect(named).toEqual(new Set([ONION_HOST]));
  });

  it("is offered on the public site's pages, except the one the onion copy lacks", () => {
    const pub = block(main, "shieldedscan.xyz");
    expect(matcher(pub, "also_on_tor")).toBe("not path /ai-agent /ai-agent/* /api/* /_next/*");
    expect(pub).toContain(`\theader @also_on_tor Onion-Location "${ONION_SITE_URL}{uri}"\n`);
    // The testnet has no onion address to offer.
    expect(main.match(/Onion-Location "/g)).toHaveLength(1);
  });
});
