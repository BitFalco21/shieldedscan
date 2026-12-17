import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CRAWL_LIMIT } from "@/lib/crawl-guard";

/**
 * The crawl guard as the proxy applies it, and the one knob that turns its per-address
 * throttle off. The e2e suite is a single address making hundreds of requests a minute, and
 * `next start` supplies a forwarded-for header even on localhost, so without the knob the
 * suite would be throttled by its own site. The knob must not disarm the agent block: a
 * self-declared bulk crawler is still refused under it.
 *
 * The limiter is module state, so each case loads a fresh copy of the proxy.
 */

const ADDRESS = "203.0.113.9";

function request(path: string, userAgent = "Mozilla/5.0 (test)"): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: { "x-forwarded-for": ADDRESS, "user-agent": userAgent },
  });
}

async function freshProxy() {
  vi.resetModules();
  return (await import("../proxy")).proxy;
}

afterEach(() => {
  delete process.env.CRAWL_GUARD_DISABLED;
});

describe("the crawl guard in the proxy", () => {
  it("throttles one address past the limit on an expensive path", async () => {
    const proxy = await freshProxy();
    let last = 200;
    for (let i = 0; i < CRAWL_LIMIT + 1; i += 1)
      last = (await proxy(request(`/block/${i}`))).status;
    expect(last).toBe(429);
  });

  it("with CRAWL_GUARD_DISABLED=1 the same address is never throttled", async () => {
    process.env.CRAWL_GUARD_DISABLED = "1";
    const proxy = await freshProxy();
    const statuses = new Set<number>();
    for (let i = 0; i < CRAWL_LIMIT + 20; i += 1)
      statuses.add((await proxy(request(`/block/${i}`))).status);
    expect([...statuses]).toEqual([200]);
  });

  it("the knob leaves the agent block armed", async () => {
    process.env.CRAWL_GUARD_DISABLED = "1";
    const proxy = await freshProxy();
    expect((await proxy(request("/block/1", "Mozilla/5.0 (compatible; GPTBot/1.0)"))).status).toBe(
      403,
    );
  });
});

describe("the hosting platform's own address", () => {
  it("is redirected before anything renders, and the crawl guard never counts it", async () => {
    const proxy = await freshProxy();
    for (let i = 0; i < CRAWL_LIMIT + 1; i += 1) {
      const response = await proxy(
        new NextRequest("https://shieldedscan.netlify.app/block/5?x=1", {
          headers: { "x-forwarded-for": ADDRESS },
        }),
      );
      expect(response.status).toBe(308);
      expect(new URL(response.headers.get("location") ?? "").pathname).toBe("/block/5");
    }
    expect((await proxy(request("/block/5"))).status).toBe(200);
  });
});

describe("who the throttle counts", () => {
  const from = (headers: Record<string, string>) =>
    new NextRequest("http://localhost:3000/block/5", {
      headers: { "user-agent": "Mozilla/5.0 (test)", ...headers },
    });

  async function lastStatus(headersFor: (i: number) => Record<string, string>): Promise<number> {
    const proxy = await freshProxy();
    let last = 0;
    for (let i = 0; i < CRAWL_LIMIT + 1; i += 1) last = (await proxy(from(headersFor(i)))).status;
    return last;
  }

  it("is the connection, so inventing forwarded-for hops does not reset it", async () => {
    const status = await lastStatus((i) => ({
      "x-nf-client-connection-ip": ADDRESS,
      "x-forwarded-for": `198.51.100.${i}, ${ADDRESS}`,
    }));
    expect(status).toBe(429);
  });

  it("is the whole IPv6 network, so moving inside it does not reset it", async () => {
    const status = await lastStatus((i) => ({
      "x-nf-client-connection-ip": `2001:db8:1:2::${i.toString(16)}`,
    }));
    expect(status).toBe(429);
  });

  it("TEMPORARY: is the visitor, not Cloudflare, on what Cloudflare proxied", async () => {
    const status = await lastStatus((i) => ({
      "cf-ray": "8f00",
      "x-nf-client-connection-ip": "192.0.2.1",
      "x-forwarded-for": `198.51.100.${i}, 192.0.2.1`,
    }));
    expect(status).toBe(200);
  });
});

describe("the browser check in the proxy", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("guards a detail page once its secret is set, and only then", async () => {
    const proxy = await freshProxy();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await proxy(request("/block/5"))).status).toBe(200);
    vi.stubEnv("HUMAN_CHECK_SECRET", "unit-test-only-".repeat(3));
    const visitor = { headers: { "x-nf-client-connection-ip": ADDRESS } };
    const page = new NextRequest("http://localhost:3000/block/5", visitor);
    expect((await proxy(page)).status).toBe(403);
    expect((await proxy(request("/blocks"))).status).toBe(200);
  });

  it("comes after the preview password, which it never stands in for", async () => {
    const proxy = await freshProxy();
    vi.stubEnv("HUMAN_CHECK_SECRET", "unit-test-only-".repeat(3));
    vi.stubEnv("SITE_PASSWORD", "secret");
    expect((await proxy(request("/block/5"))).status).toBe(401);
  });
});
