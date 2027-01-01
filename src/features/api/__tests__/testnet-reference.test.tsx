import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { V1_STREAM_LIMITS, V1_TESTNET_LIMITS } from "../../../../server/v1/descriptor";

/**
 * The API reference on the testnet site: it documents the API a reader of that site means, with that
 * chain's addresses, and nothing that API would answer 404 or 400 to. `NEXT_PUBLIC_NETWORK` alone
 * decides it, as at the build.
 */

const load = async (network: "mainnet" | "testnet") => {
  vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", undefined);
  vi.resetModules();
  return {
    catalogue: await import("@/api-catalogue"),
    reference: (await import("@/api-catalogue/reference")).REFERENCE,
    testnet: await import("@/api-catalogue/testnet"),
    base: await import("@/api-catalogue/base-url"),
    domain: await import("@/domain"),
    page: (await import("../ApiDocsPage")).ApiDocsPage,
  };
};

beforeEach(() => vi.resetModules());
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});

const MAINNET_HOST = "https://api.shieldedscan.xyz";
const TESTNET_HOST = "https://api-testnet.shieldedscan.xyz";

describe("the API reference on testnet", () => {
  it("documents exactly the endpoints that API serves, and the stream", async () => {
    const { reference, testnet } = await load("testnet");
    const paths = reference.groups.flatMap((g) => g.endpoints).map((e) => e.path);
    expect(new Set(paths)).toEqual(new Set([...testnet.TESTNET_ENDPOINTS, "/v1/stream"]));
  });

  it("builds every command, sample and program on testnet's host", async () => {
    const { catalogue, reference, base } = await load("testnet");
    const endpoints = reference.groups.flatMap((g) => g.endpoints);
    const runnable = [
      ...endpoints.map((e) => catalogue.curlCommand(e)),
      ...endpoints.flatMap((e) => (e.stream ? [e.stream.client] : [])),
      ...reference.codeExamples.map((e) => e.code),
    ];
    expect(runnable.length).toBeGreaterThan(20);
    for (const code of runnable) {
      expect(code).toMatch(/api-testnet\.shieldedscan\.xyz/);
      expect(code).not.toContain("//api.shieldedscan.xyz");
      // A mainnet address there would be refused.
      expect(code).not.toMatch(/\b(t1|t3)[1-9A-HJ-NP-Za-km-z]{33}\b/);
    }
    // Assistants reach mainnet's server: testnet has none.
    expect(base.MCP_URL).toBe(`${MAINNET_HOST}/mcp`);
  });

  it("prefills what exists on that chain, and no file", async () => {
    const { reference, domain } = await load("testnet");
    const params = reference.groups.flatMap((g) => g.endpoints).flatMap((e) => e.params);
    expect(params.some((p) => p.name === "format" && p.type === "csv | json")).toBe(false);
    for (const p of params.filter((p) => p.required)) expect(p.example, p.name).toBeTruthy();
    const addresses = params.filter((p) => p.name === "address");
    expect(addresses.length).toBe(3);
    for (const p of addresses) {
      expect(domain.zcashAddressNetwork(p.example!)).toBe("testnet");
      expect(p.type).not.toMatch(/\b(t1|t3|u1|zs|tu1)…/);
    }
  });

  const textsOf = (r: Awaited<ReturnType<typeof load>>["reference"]) => [
    ...r.groups
      .flatMap((g) => g.endpoints)
      .flatMap((e) => [
        e.title,
        e.description,
        ...e.params.map((p) => p.description),
        ...(e.notes ?? []),
      ]),
    ...r.conventions.filter((c) => c.id !== "testnet").map((c) => c.body),
    ...r.errors.map((e) => e.meaning),
    ...r.rateLimits.map((l) => l.note),
  ];

  it("says nothing of what testnet has not", async () => {
    const { reference } = await load("testnet");
    const onlyOnMainnet =
      /swap|venue|cross-?chain|price|\bUSD\b|onion|\bTor\b|rich list|transfer|1 ZEC|open dataset/i;
    expect(textsOf(reference).filter((t) => onlyOnMainnet.test(t))).toEqual([]);
  });

  it("rewords only texts that exist, so that a changed original is noticed", async () => {
    const { catalogue, testnet } = await load("testnet");
    const original = textsOf({
      groups: catalogue.API_GROUPS,
      conventions: catalogue.API_CONVENTIONS,
      errors: catalogue.API_ERRORS,
      rateLimits: catalogue.API_RATE_LIMITS,
      codeExamples: [],
    } as never).join("\n");
    for (const [from] of testnet.REWORDED) expect(original).toContain(from);
  });

  it("states the limits that API states", async () => {
    const { reference } = await load("testnet");
    const row = (scope: string) =>
      Number(reference.rateLimits.find((r) => r.scope === scope)!.limit.replace(/\D/g, ""));
    const { perIpBurst, perIpSustained, globalCeiling, blockList, unspentOutputs } =
      V1_TESTNET_LIMITS;
    expect([
      row("Per IP, burst"),
      row("Per IP, sustained"),
      row("Global, all callers"),
      row("Block list, per IP, burst"),
      row("Block list, per IP, sustained"),
      row("Block list, all callers"),
      row("Unspent outputs, per IP, burst"),
      row("Unspent outputs, per IP, sustained"),
      row("Unspent outputs, all callers"),
      row("Stream, per IP, opened"),
      row("Stream, all callers, opened"),
    ]).toEqual(
      [
        perIpBurst,
        perIpSustained,
        globalCeiling,
        blockList.perIpBurst,
        blockList.perIpSustained,
        blockList.globalCeiling,
        unspentOutputs.perIpBurst,
        unspentOutputs.perIpSustained,
        unspentOutputs.globalCeiling,
        V1_STREAM_LIMITS.perIpSustained,
        V1_STREAM_LIMITS.globalCeiling,
      ].map((l) => l.events),
    );
    const scopes = reference.rateLimits.map((r) => r.scope).join("\n");
    expect(scopes).not.toMatch(/Tor|MCP|export|analytics|Name/i);
  });

  it("prints the page with that host, and says whose the examples are", async () => {
    const { page: Page } = await load("testnet");
    const { container } = render(<Page />);
    const text = container.textContent ?? "";
    expect(text).toContain(TESTNET_HOST);
    expect(text).toContain("FROM MAINNET");
    expect(container.querySelector("#crosschain-transfers, #reorgs, #address-export")).toBeNull();
  });
});

describe("the API reference on mainnet", () => {
  it("is the whole catalogue, on mainnet's host", async () => {
    const { catalogue, reference, base, page: Page } = await load("mainnet");
    expect(reference.groups).toBe(catalogue.API_GROUPS);
    expect(base.API_BASE_URL).toBe(MAINNET_HOST);
    const text = render(<Page />).container.textContent ?? "";
    expect(text).not.toContain("FROM MAINNET");
  });
});
