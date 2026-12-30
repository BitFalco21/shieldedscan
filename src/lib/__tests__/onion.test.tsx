import { cleanup, render, screen } from "@testing-library/react";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CRAWL_LIMIT } from "../crawl-guard";
import { ONION_API_URL, ONION_SITE_URL } from "../onion";

/**
 * The copy of the site built for the onion address. Only `NEXT_PUBLIC_SITE_URL` tells it what it
 * is, so every difference is derived from that one variable and none can be forgotten at a build.
 */

vi.mock("next/navigation", () => ({ usePathname: () => "/blocks" }));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", ONION_SITE_URL);
  vi.stubEnv("NEXT_PUBLIC_STAGE", "public");
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", undefined);
  vi.resetModules();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the onion copy", () => {
  it("calls the API inside Tor and is never indexed", async () => {
    const site = await import("../site");
    expect(site.isOnion).toBe(true);
    expect(site.apiBaseUrl).toBe(ONION_API_URL);
    expect(site.isIndexable).toBe(false);
    const robots = (await import("@/app/robots")).default();
    expect(robots.rules).toEqual([{ userAgent: "*", disallow: "/" }]);
  });

  it("prints the readable name on share images", async () => {
    expect((await import("../site")).siteLabel).toBe("shieldedscan.xyz");
  });

  it("sends headers a plain-http page can live with, and lets no request leave Tor", async () => {
    const config = (await import("../../../next.config")).default;
    const all = (await config.headers!()).find((h) => h.source === "/:path*")!.headers;
    const value = (key: string) => all.find((h) => h.key === key)?.value;
    expect(value("Strict-Transport-Security")).toBeUndefined();
    expect(value("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(value("Referrer-Policy")).toBe("same-origin");
    const csp = value("Content-Security-Policy")!;
    expect(csp).not.toContain("upgrade-insecure-requests");
    expect(csp).not.toContain("shieldedscan.xyz");
    expect(csp).toContain(`connect-src 'self' ${ONION_API_URL};`);
  });

  it("throttles nobody by address, because over Tor there is only one", async () => {
    const { proxy } = await import("@/proxy");
    let last = 0;
    for (let i = 0; i < CRAWL_LIMIT + 5; i += 1) {
      last = proxy(
        new NextRequest(`${ONION_SITE_URL}/block/${i}`, {
          headers: { "x-forwarded-for": "172.20.0.9", "user-agent": "Mozilla/5.0" },
        }),
      ).status;
    }
    expect(last).toBe(200);
  });

  it("offers no link to our other sites and does not credit a host it does not use", async () => {
    const { SiteFooter } = await import("@/components/SiteFooter");
    const { SiteNav } = await import("@/components/SiteNav");
    const { container } = render(
      <>
        <SiteNav />
        <SiteFooter />
      </>,
    );
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.length).toBeGreaterThan(10);
    expect(hrefs.filter((h) => h.includes("shieldedscan.xyz"))).toEqual([]);
    expect(screen.queryByText(/powered by Netlify/)).toBeNull();
    // Its reader is already there.
    expect(screen.queryByRole("link", { name: "tor" })).toBeNull();
  });

  it("documents calls that work inside Tor, and an MCP address that assistants can reach", async () => {
    const { API_CODE_EXAMPLES, API_CONVENTIONS, API_GROUPS, curlCommand } =
      await import("@/api-catalogue");
    const { MCP_URL } = await import("@/api-catalogue/base-url");
    expect(MCP_URL).toBe("https://api.shieldedscan.xyz/mcp");
    const commands = [
      ...API_GROUPS.flatMap((g) => g.endpoints.map(curlCommand)),
      ...API_CODE_EXAMPLES.find((e) => e.language === "cURL")!
        .code.split("\n")
        .filter((l) => l.startsWith("curl")),
      ...API_CONVENTIONS.flatMap((c) => c.body.match(/curl [^`]+/g) ?? []),
    ];
    expect(commands.length).toBeGreaterThan(20);
    for (const command of commands) {
      const socket = command.includes(" ws://");
      expect(command).toMatch(
        socket
          ? /^websocat --socks5 127\.0\.0\.1:9050 /
          : /^curl --proxy socks5h:\/\/127\.0\.0\.1:9050 /,
      );
      expect(command).toContain(socket ? ONION_API_URL.replace("http:", "ws:") : ONION_API_URL);
    }
    const example = (language: string) =>
      API_CODE_EXAMPLES.find((e) => e.language === language)!.code;
    expect(example("Python")).toContain("socks5h://127.0.0.1:9050");
    expect(example("JavaScript")).toContain("run this in Tor Browser");
    expect(example("MCP")).toContain("That address is outside Tor");
  });

  it("warns that the MCP address it shows is outside Tor", async () => {
    const { McpPage } = await import("@/features/api/McpPage");
    const { container } = render(<McpPage />);
    expect(container.textContent).toMatch(/This address is outside Tor\./);
    expect(container.textContent).toContain(`${ONION_API_URL}/mcp`);
  });

  it("says in its privacy text which address each statement is about", async () => {
    const facts = await import("@/content/privacy-facts");
    const api = facts.PRIVACY_CLOUDFLARE.find((c) => c.id === "cloudflare-not-api")!.body;
    expect(api).toContain("Requests to `https://api.shieldedscan.xyz`");
    expect(facts.PRIVACY_PROCESSORS_INTRO).toContain("only netcup for the onion address");
    expect(facts.PRIVACY_TOR_INTRO).toContain(`\`${ONION_API_URL.replace("http://", "")}\``);
  });
});

describe("every other copy", () => {
  it("is not the onion one", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://shieldedscan.xyz");
    const site = await import("../site");
    expect(site.isOnion).toBe(false);
    expect(site.isIndexable).toBe(true);
    expect(site.apiBaseUrl).toBe("https://api.shieldedscan.xyz");
  });
});
