import { describe, expect, it } from "vitest";
import {
  CRAWL_LIMIT,
  PAGE_LIMIT,
  POLL_LIMIT,
  RateLimiter,
  crawlLimiters,
  crawlVerdict,
  isBlockedAgent,
  isExpensivePath,
  visitorKey,
} from "../crawl-guard";

describe("isBlockedAgent", () => {
  it("refuses self-declared bulk scrapers, case-insensitively", () => {
    expect(isBlockedAgent("Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)")).toBe(
      true,
    );
    expect(
      isBlockedAgent(
        "Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)",
      ),
    ).toBe(true);
    expect(
      isBlockedAgent("mozilla/5.0 (compatible; ahrefsbot/7.0; +http://ahrefs.com/robot/)"),
    ).toBe(true);
  });

  it("lets readers and search engines through", () => {
    expect(
      isBlockedAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36",
      ),
    ).toBe(false);
    expect(
      isBlockedAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"),
    ).toBe(false);
    expect(
      isBlockedAgent("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)"),
    ).toBe(false);
    expect(
      isBlockedAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:130.0) Gecko/20100101 Firefox/130.0",
      ),
    ).toBe(false);
    expect(isBlockedAgent(null)).toBe(false);
  });
});

describe("isExpensivePath", () => {
  it("names the enumerable pages and nothing else", () => {
    for (const p of [
      "/tx/abc",
      "/block/123",
      "/address/t1x",
      "/blocks",
      "/blocks/",
      "/txs",
      "/search",
      "/cross-chain",
      "/cross-chain/flows",
      "/api/hub-queue",
      "/api/resolve",
      "/api/learn",
      "/compare/card",
      "/quantum/card",
      "/name/zenith/opengraph-image",
      "/name/zenith/opengraph-image-1a2b3c",
    ]) {
      expect(isExpensivePath(p), p).toBe(true);
    }
    for (const p of [
      "/",
      "/shielded",
      "/analytics",
      "/api/live",
      "/api/stats",
      "/api/hub-queuex",
      "/api-docs",
      "/privacy",
      "/blocksmith",
      "/transactions",
    ]) {
      expect(isExpensivePath(p), p).toBe(false);
    }
  });
});

describe("RateLimiter", () => {
  it("allows exactly the limit inside one window, then refuses", () => {
    const l = new RateLimiter(3, 1_000);
    expect([l.allow("a", 0), l.allow("a", 10), l.allow("a", 20)]).toEqual([true, true, true]);
    expect(l.allow("a", 30)).toBe(false);
    expect(l.allow("b", 30)).toBe(true); // another address is another budget
  });

  it("forgets after the window", () => {
    const l = new RateLimiter(1, 1_000);
    expect(l.allow("a", 0)).toBe(true);
    expect(l.allow("a", 500)).toBe(false);
    expect(l.allow("a", 1_000)).toBe(true);
  });

  it("does not grow without bound under a flood of distinct keys", () => {
    const l = new RateLimiter(1, 1_000);
    for (let i = 0; i < 50_000; i += 1) l.allow(`k${i}`, 0);
    expect(l.size).toBeLessThanOrEqual(20_000);
  });
});

describe("crawlVerdict", () => {
  const ua = "Mozilla/5.0 Chrome/128.0";
  const from = (clientId: string | null, pathname: string, userAgent: string = ua) => ({
    pathname,
    userAgent,
    clientId,
  });
  /** How many of `n` requests are let through. */
  const allowed = (n: number, make: (i: number) => ReturnType<typeof from>) => {
    const limiters = crawlLimiters();
    let count = 0;
    for (let i = 0; i < n; i += 1) count += +(crawlVerdict(make(i), limiters, 0) === "allow");
    return count;
  };

  it("limits every page, with the larger allowance for the ordinary ones", () => {
    expect(allowed(1_000, (i) => from("1.2.3.4", `/tx/${i}`))).toBe(CRAWL_LIMIT);
    expect(allowed(1_000, (i) => from("1.2.3.4", `/api/resolve?q=${i}`.split("?")[0]!))).toBe(
      CRAWL_LIMIT,
    );
    for (const page of ["/", "/pulse", "/name/zenith", "/charts/difficulty"]) {
      expect(
        allowed(1_000, () => from("1.2.3.4", page)),
        page,
      ).toBe(PAGE_LIMIT);
    }
    expect(PAGE_LIMIT).toBeGreaterThan(CRAWL_LIMIT);
  });

  it("counts the two apart, so reading pages never uses up a visitor's lookups", () => {
    const limiters = crawlLimiters();
    for (let i = 0; i < PAGE_LIMIT + 10; i += 1) crawlVerdict(from("1.2.3.4", "/"), limiters, 0);
    expect(crawlVerdict(from("1.2.3.4", "/"), limiters, 0)).toBe("throttled");
    expect(crawlVerdict(from("1.2.3.4", "/tx/abc"), limiters, 0)).toBe("allow");
  });

  it("counts an IPv6 connection once, whichever of its addresses it uses", () => {
    expect(allowed(1_000, (i) => from(`2001:db8:1:1::${i.toString(16)}`, "/tx/abc"))).toBe(
      CRAWL_LIMIT,
    );
    expect(allowed(1_000, (i) => from(`2001:db8:1:${i.toString(16)}::1`, "/tx/abc"))).toBe(1_000);
  });

  it("never refuses a request it cannot attribute", () => {
    // The alternative is refusing everyone on a header change.
    expect(allowed(1_000, () => from(null, "/tx/abc"))).toBe(1_000);
  });

  it("refuses a blocked agent on every path, before any counting", () => {
    const limiters = crawlLimiters();
    expect(crawlVerdict(from("1.2.3.4", "/", "GPTBot/1.0"), limiters)).toBe("blocked-agent");
    expect(limiters.page.size + limiters.expensive.size).toBe(0);
  });

  it("lets search engines and link previews read pages and share images", () => {
    for (const agent of [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)",
      "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
      "Twitterbot/1.0",
      "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
      "TelegramBot (like TwitterBot)",
      "WhatsApp/2.23.20.0",
      "LinkedInBot/1.0 (compatible; Mozilla/5.0; +http://www.linkedin.com)",
    ]) {
      for (const path of ["/", "/fact-check", "/compare/card"]) {
        expect(crawlVerdict(from("1.2.3.4", path, agent), crawlLimiters()), agent).toBe("allow");
      }
    }
  });
});

describe("visitorKey", () => {
  it("is the address for IPv4, and the /64 for IPv6 however it is written", () => {
    expect(visitorKey("203.0.113.9")).toBe("203.0.113.9");
    expect(visitorKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    const network = "2001:db8:0:1::/64";
    for (const written of [
      "2001:db8:0:1::1",
      "2001:0DB8:0000:0001:aaaa:bbbb:cccc:dddd",
      "2001:db8::1:0:0:0:5",
    ]) {
      expect(visitorKey(written), written).toBe(network);
    }
    expect(visitorKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(visitorKey("::1")).toBe("0:0:0:0::/64");
  });
});

describe("answer-time AI fetchers are allowed", () => {
  it("lets ChatGPT-User, OAI-SearchBot and PerplexityBot through while GPTBot stays refused", () => {
    expect(
      isBlockedAgent("Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)"),
    ).toBe(false);
    expect(isBlockedAgent("Mozilla/5.0 (compatible; OAI-SearchBot/1.0)")).toBe(false);
    expect(isBlockedAgent("Mozilla/5.0 (compatible; PerplexityBot/1.0)")).toBe(false);
    expect(isBlockedAgent("Mozilla/5.0 (compatible; GPTBot/1.2)")).toBe(true);
  });
});

describe("polling endpoints", () => {
  it("are counted on their own, so a busy tab never uses up a reader's pages", () => {
    const limiters = crawlLimiters();
    const ask = (pathname: string) =>
      crawlVerdict(
        { pathname, userAgent: "Mozilla/5.0", clientId: "203.0.113.7" },
        limiters,
        1_000,
      );
    for (let i = 0; i < POLL_LIMIT; i += 1) expect(ask("/api/live")).toBe("allow");
    expect(ask("/api/pulse/window")).toBe("throttled");
    expect(ask("/")).toBe("allow");
    expect(ask("/tx/abc")).toBe("allow");
  });
});
