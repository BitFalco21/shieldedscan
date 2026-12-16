// @vitest-environment node
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CROSS_CHAIN_PAGES,
  LINK_PREVIEW_AGENTS,
  LINK_PREVIEW_LIMIT,
  PASS_COOKIE,
  humanCheck,
  isCheckedPath,
  isLinkPreviewAgent,
} from "../human-check";
import { SOLVER } from "../human-check-script";
import { HumanCheckTokens } from "../human-check-token";

const SECRET = "unit-test-only-".repeat(3);
const ADDRESS = "203.0.113.5";
const BLOCK = "/block/3428150";

const solve = new Function(`${SOLVER}; return solve;`)() as (
  challenge: string,
  onRound: () => void,
) => Promise<string>;

const request = (path: string, headers: Record<string, string> = {}, method = "GET"): NextRequest =>
  new NextRequest(`https://explorer.example${path}`, {
    method,
    headers: { "x-nf-client-connection-ip": ADDRESS, ...headers },
  });

const passFor = async (address = ADDRESS) =>
  `${PASS_COOKIE}=${await new HumanCheckTokens(SECRET).issuePass(address, Math.floor(Date.now() / 1000))}`;

beforeEach(() => vi.stubEnv("HUMAN_CHECK_SECRET", SECRET));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("which pages are checked", () => {
  const checked = (path: string) => {
    const url = new URL(path, "https://explorer.example");
    return isCheckedPath(url.pathname, url.searchParams);
  };

  it.each([
    "/tx/abc",
    BLOCK,
    "/address/t1abc?name=zenith",
    "/cross-chain/thor-8842",
    "/blocks?before=abc",
    "/txs?kind=shielded&after=abc",
    "/network/nodes?before=abc",
    "/%74x/abc",
    "/tx/%E0%A4%A",
  ])("checks %s", (path) => expect(checked(path)).toBe(true));

  it.each([
    "/",
    "/?before=abc",
    "/blocks",
    "/txs?kind=shielded",
    "/cross-chain",
    "/cross-chain/flows?range=30d",
    "/address",
    "/search?q=abc",
    "/privacy",
    "/api/resolve?q=1&before=2",
    "/api/hub-queue/abc",
    "/tx/abc/opengraph-image",
    "/tx/abc/opengraph-image-1x2y3z?before=1",
    "/name/zenith/opengraph-image",
  ])("leaves %s alone", (path) => expect(checked(path)).toBe(false));

  it("does not take an escaped slash for a share image", () => {
    expect(checked("/tx/abc%2Fopengraph-image")).toBe(true);
  });

  it("knows every page under /cross-chain that is not one transfer", () => {
    const pages = readdirSync(join(process.cwd(), "src/app/cross-chain"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("["))
      .map((entry) => entry.name);
    expect([...CROSS_CHAIN_PAGES].sort()).toEqual(pages.sort());
  });
});

describe("when it is off", () => {
  it.each([
    ["", "not set"],
    ["too-short", "shorter than 32 characters"],
  ])("a secret of %j lets everything through and says so once", async (secret, reason) => {
    vi.resetModules();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubEnv("HUMAN_CHECK_SECRET", secret);
    const fresh = await import("../human-check");
    expect(await fresh.humanCheck(request(BLOCK))).toBeNull();
    expect(await fresh.humanCheck(request(BLOCK))).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain(reason);
    if (secret) expect(warn.mock.calls[0]![0]).not.toContain(secret);
  });

  it("TEMPORARY: lets through what Cloudflare proxied", async () => {
    expect(await humanCheck(request(BLOCK, { "cf-ray": "8f00" }))).toBeNull();
  });
});

describe("without a pass", () => {
  it("answers a page no cache may keep, under its own policy", async () => {
    const res = (await humanCheck(request(BLOCK)))!;
    expect(res.status).toBe(403);
    for (const name of ["cache-control", "cdn-cache-control", "netlify-cdn-cache-control"]) {
      expect(res.headers.get(name), name).toBe("no-store");
    }
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("allows exactly the scripts and style the page carries", async () => {
    const res = (await humanCheck(request(BLOCK)))!;
    const policy = res.headers.get("content-security-policy")!;
    const html = await res.text();
    const inline = [...html.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)];
    expect(inline).toHaveLength(3);
    for (const [, , text] of inline) {
      expect(policy).toContain(`'sha256-${createHash("sha256").update(text!).digest("base64")}'`);
    }
    expect(policy).not.toContain("unsafe-inline");
  });

  it("prints nothing from the request", async () => {
    const res = (await humanCheck(request("/tx/%3Cscript%3Eprobe?before=probe%22")))!;
    expect(await res.text()).not.toContain("probe");
  });

  it("answers HEAD with the same status and no body", async () => {
    const res = (await humanCheck(request(BLOCK, {}, "HEAD")))!;
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("");
  });

  it.each(["POST", "PUT", "OPTIONS", "DELETE"])("%s is not a way round it", async (method) => {
    expect((await humanCheck(request(BLOCK, {}, method)))!.status).toBe(403);
  });
});

describe("the answer", () => {
  const challenge = async () =>
    /data-challenge="([0-9a-f]{64})"/.exec(await (await humanCheck(request(BLOCK)))!.text())![1]!;

  it("earns a pass that opens the page, from that network only", async () => {
    const answer = await solve(await challenge(), () => {});
    const res = (await humanCheck(request(BLOCK, { "x-human-check": answer }, "POST")))!;
    expect(res.status).toBe(204);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(
      /^__Host-browser-check=\d{10}\.[\w-]{43}; Path=\/; Max-Age=43200; Secure; HttpOnly; SameSite=Lax$/,
    );
    // Next repeats a cookie set through its own API here, in reach of scripts.
    expect(res.headers.get("x-middleware-set-cookie")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");

    const pass = { cookie: cookie.split(";")[0]! };
    expect(await humanCheck(request("/tx/other", pass))).toBeNull();
    expect(
      (await humanCheck(request(BLOCK, { ...pass, "x-nf-client-connection-ip": "203.0.113.6" })))!
        .status,
    ).toBe(403);
  });

  it("earns nothing when wrong, or when sent as anything but a POST", async () => {
    const wrong = (await humanCheck(
      request(BLOCK, { "x-human-check": "1.2.3.4.5.6.7.8" }, "POST"),
    ))!;
    expect(wrong.status).toBe(403);
    expect(wrong.headers.get("set-cookie")).toBeNull();
    const answer = await solve(await challenge(), () => {});
    const get = (await humanCheck(request(BLOCK, { "x-human-check": answer })))!;
    expect(get.status).toBe(403);
    expect(get.headers.get("set-cookie")).toBeNull();
  });

  it("confirms a pass that came back, and only that", async () => {
    const ask = async (cookie: string) =>
      (await humanCheck(request(BLOCK, { "x-human-check": "confirm", cookie }, "POST")))!;
    expect((await ask(await passFor())).status).toBe(204);
    expect((await ask(await passFor("203.0.113.6"))).status).toBe(403);
    expect((await ask("other=1")).status).toBe(403);
    expect((await ask(await passFor())).headers.get("set-cookie")).toBeNull();
  });

  it("tells a visitor whose address keeps changing, instead of looping", async () => {
    const moved = (await humanCheck(request(BLOCK, { cookie: await passFor("203.0.113.6") })))!;
    expect(await moved.text()).toContain("data-stuck>");
    const none = (await humanCheck(request(BLOCK)))!;
    expect(await none.text()).not.toContain("data-stuck>");
  });

  it("finds the pass among other cookies and survives malformed ones", async () => {
    const pass = await passFor();
    expect(await humanCheck(request(BLOCK, { cookie: `a=1; ${pass}; b=%E0%A4%A` }))).toBeNull();
    const broken = await humanCheck(request(BLOCK, { cookie: `;;=;${PASS_COOKIE}=%E0%A4%A` }));
    expect(broken!.status).toBe(403);
  });
});

describe("link previews", () => {
  it.each(LINK_PREVIEW_AGENTS)("knows %s inside a longer name", (name) => {
    expect(isLinkPreviewAgent(`Mozilla/5.0 (compatible; ${name.toUpperCase()}/1.0)`)).toBe(true);
  });

  it("gives search engines, browsers and the nameless no exemption", () => {
    for (const ua of ["Googlebot/2.1", "bingbot/2.0", "Mozilla/5.0 (X11; Linux) Chrome/140", null])
      expect(isLinkPreviewAgent(ua)).toBe(false);
  });

  it("lets a preview through up to its own limit, then checks it like anyone", async () => {
    const headers = { "user-agent": "Twitterbot/1.0", "x-nf-client-connection-ip": "203.0.113.77" };
    for (let i = 0; i < LINK_PREVIEW_LIMIT; i += 1) {
      expect(await humanCheck(request(`/tx/${i}`, headers))).toBeNull();
    }
    expect((await humanCheck(request("/tx/more", headers)))!.status).toBe(403);
  });
});
