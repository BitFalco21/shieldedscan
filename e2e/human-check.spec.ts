/**
 * The browser check (`src/lib/human-check.ts`) as a visitor meets it. Run by
 * `playwright.human-check.config.ts`, the only server that has it switched on.
 *
 * Off the hosting platform the connection address comes from a header, which is what lets these
 * tests be several visitors, and one visitor whose address changes.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { CHECK_MESSAGES } from "../src/lib/human-check-script";
import { PASS_COOKIE } from "../src/lib/human-check";
import { SHIELDED_TXID, SPROUT_TXID, TIP_HEIGHT, TRANSPARENT_ADDR } from "./surface";

const IP = "x-nf-client-connection-ip";
const ADDRESS = "203.0.113.5";
const BLOCK = `/block/${TIP_HEIGHT}`;
const CHECK = "#check";

test.use({ extraHTTPHeaders: { [IP]: ADDRESS } });

/** Status of every document the page itself loads, in order. */
function documents(page: Page): number[] {
  const seen: number[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "document") seen.push(response.status());
  });
  return seen;
}

/** Keeps the check from finishing, so its page can be looked at. */
const holdCheck = (page: Page) =>
  page.route("**/*", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );

test.describe("a first visit", () => {
  test("solves, lands on the page asked for, and is not asked again", async ({ page, context }) => {
    const seen = documents(page);
    await page.goto(`${BLOCK}?from=bookmark#transactions`);
    await expect(page.locator("main h1")).toContainText(/block/i);
    expect(seen).toEqual([403, 200]);
    // The same address, query and fragment, with nothing of the check left in it.
    expect(page.url()).toMatch(new RegExp(`${BLOCK}\\?from=bookmark#transactions$`));

    const cookies = await context.cookies();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatchObject({
      name: PASS_COOKIE,
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    });
    expect(cookies[0]!.expires - Date.now() / 1000).toBeLessThanOrEqual(12 * 3600);
    expect(await page.evaluate(() => [document.cookie, localStorage.length])).toEqual(["", 0]);

    await page.goto(`/address/${TRANSPARENT_ADDR}`);
    await page.goto(`/tx/${SPROUT_TXID}`);
    expect(seen).toEqual([403, 200, 200, 200]);
  });

  test("adds no step to the history: back goes back, forward returns", async ({ page }) => {
    await page.goto("/privacy");
    await page.goto(BLOCK);
    await expect(page.locator("main h1")).toContainText(/block/i);
    await page.goBack();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.locator("main h1")).toContainText(/privacy/i);
    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`${BLOCK}$`));
    await expect(page.locator("main h1")).toContainText(/block/i);
  });

  test("a click inside the site becomes a page load, then later clicks do not", async ({
    page,
  }) => {
    await page.goto("/blocks");
    const links = page.locator('main table a[href^="/block/"]');
    const flights: number[] = [];
    page.on("response", (response) => {
      if (response.request().headers()["rsc"] === "1") flights.push(response.status());
    });
    const seen = documents(page);
    await page.waitForLoadState("networkidle");
    await links.first().click();
    await page.waitForURL("**/block/*");
    await expect(page.locator(CHECK)).toHaveCount(0);
    expect(flights).toContain(403);
    expect(seen).toEqual([403, 200]);

    await page.goto("/blocks");
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => Object.assign(window, { sameDocument: true }));
    await links.nth(1).click();
    await page.waitForURL("**/block/*");
    await expect(page.locator("main h1")).toContainText(/block/i);
    expect(await page.evaluate(() => "sameDocument" in window)).toBe(true);
  });

  test("a saved later page of a list keeps its place", async ({ page }) => {
    await page.goto("/blocks");
    const older = await page.locator('a[href*="before="]').first().getAttribute("href");
    await page.goto(older!);
    await expect(page.locator("main table")).toBeVisible();
    expect(page.url()).toContain(older);
  });
});

test.describe("a visit that cannot finish says why, and does not loop", () => {
  test("cookies refused", async ({ page }) => {
    const seen = documents(page);
    // The answer is right and its cookie never sticks; the question after it is the server's own.
    await page.route("**/*", (route) => {
      const sent = route.request().headers()["x-human-check"];
      return sent && sent !== "confirm" ? route.fulfill({ status: 204 }) : route.continue();
    });
    await page.goto(BLOCK);
    await expect(page.getByRole("status")).toHaveText(CHECK_MESSAGES.cookies);
    await expect(page.getByRole("button", { name: "try again" })).toBeVisible();
    await page.waitForTimeout(1500);
    expect(seen).toEqual([403]);
  });

  /** Gives each request the address `addressFor` picks for it, as a pooled network would. */
  const roam = (page: Page, addressFor: (isPage: boolean) => string) =>
    page.route("**/*", (route) =>
      route.continue({
        headers: {
          ...route.request().headers(),
          [IP]: addressFor(route.request().resourceType() === "document"),
        },
      }),
    );

  test("an address that changed once, or on the way, is checked again unasked", async ({
    page,
  }) => {
    const seen = documents(page);
    let requests = 0;
    // The page, its answer and its reload come from three addresses, then it settles.
    await roam(page, () => `198.51.100.${Math.min(++requests, 4)}`);
    await page.goto(BLOCK);
    await expect(page.locator("main h1")).toContainText(/block/i);
    await expect(page.locator(CHECK)).toHaveCount(0);
    expect(seen.at(-1)).toBe(200);
  });

  test("an address that never settles", async ({ page }) => {
    const seen = documents(page);
    let loads = 0;
    // Steady while a page solves, different for every load: the pass is always for the last one.
    await roam(page, (isPage) => `198.51.100.${isPage ? ++loads : loads}`);
    await page.goto(BLOCK);
    await expect(page.getByRole("status")).toHaveText(CHECK_MESSAGES.moving, { timeout: 15_000 });
    await page.waitForTimeout(1500);
    // The first visit and three more on its own, then the page that stops.
    expect(seen).toEqual([403, 403, 403, 403, 403]);
  });

  test("too many requests", async ({ page }) => {
    await page.route("**/*", (route) =>
      route.request().method() === "POST" ? route.fulfill({ status: 429 }) : route.continue(),
    );
    await page.goto(BLOCK);
    await expect(page.getByRole("status")).toHaveText(CHECK_MESSAGES.busy);
  });

  test("a lost connection, and trying again once it is back", async ({ page }) => {
    await holdCheck(page);
    await page.goto(BLOCK);
    await expect(page.getByRole("status")).toHaveText(CHECK_MESSAGES.failed);
    await page.unrouteAll();
    await page.getByRole("button", { name: "try again" }).click();
    await expect(page.locator("main h1")).toContainText(/block/i);
    await expect(page.locator(CHECK)).toHaveCount(0);
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("one sentence says what is needed and where the data is without it", async ({ page }) => {
    await page.goto(BLOCK);
    await expect(page.getByText(/needs JavaScript and a current browser/)).toBeVisible();
    await expect(page.getByRole("link", { name: "public API" })).toHaveAttribute(
      "href",
      "/api-docs",
    );
    await expect(page.getByRole("button")).toHaveCount(0);
    expect((await page.goto("/api-docs"))!.status()).toBe(200);
  });
});

test("a browser too old to read the script is left with the same sentence", async ({ page }) => {
  await page.route("**/*", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("(() => {", "(() => { ??= unreadable");
    const headers = { ...response.headers(), "content-security-policy": "" };
    await route.fulfill({ response, body, headers });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.goto(BLOCK);
  await expect(page.getByText(/needs JavaScript and a current browser/)).toBeVisible();
  expect(errors).toEqual(["SyntaxError"]);
});

test.describe("at the HTTP boundary", () => {
  test("a pass opens pages for its own address only, and is never set on one", async ({
    page,
    request,
  }) => {
    await page.goto(BLOCK);
    await expect(page.locator("main h1")).toContainText(/block/i);
    const [pass] = await page.context().cookies();
    const cookie = `${pass!.name}=${pass!.value}`;

    const url = `/address/${TRANSPARENT_ADDR}`;
    const own = await request.get(url, { headers: { cookie, [IP]: ADDRESS } });
    expect(own.status()).toBe(200);
    // Still one shared copy for everyone: no cookie on it, and none in its cache key.
    expect(own.headers()["set-cookie"]).toBeUndefined();
    expect(own.headers()["netlify-cdn-cache-control"]).toContain("public");
    expect(own.headers()["netlify-vary"]).not.toContain("cookie");
    expect(own.headers()["vary"] ?? "").not.toMatch(/cookie/i);

    const copied = await request.get(url, { headers: { cookie, [IP]: "203.0.113.6" } });
    expect(copied.status()).toBe(403);
    expect(copied.headers()["netlify-cdn-cache-control"]).toBe("no-store");
    expect(copied.headers()["cache-control"]).toBe("no-store");
    expect(copied.headers()["content-security-policy"]).toContain("default-src 'none'");
  });

  test("no method gets the page without a pass", async ({ request }) => {
    for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]) {
      expect((await request.fetch(BLOCK, { method })).status(), method).toBe(403);
    }
  });

  for (const path of [
    "/",
    "/blocks",
    "/txs?kind=shielded",
    "/cross-chain",
    "/cross-chain/flows",
    "/cross-chain/tokens",
    "/cross-chain/protocols",
    "/robots.txt",
    "/api/stats",
    "/api/resolve?q=2481032",
    `/tx/${SHIELDED_TXID}/opengraph-image`,
  ]) {
    test(`${path} is not checked`, async ({ request }) => {
      expect((await request.get(path)).status()).toBe(200);
    });
  }

  for (const [path, title] of [
    [`/tx/${SHIELDED_TXID}`, "Transaction a3f29c4e…00000000"],
    [BLOCK, `Block ${TIP_HEIGHT}`],
    [`/address/${TRANSPARENT_ADDR}`, "Address t1XWk29d…dr000001"],
    ["/cross-chain/thor-8842", "Transfer thor-8842"],
  ] as const) {
    test(`a link-preview service gets a card for ${path}, not the page`, async ({ request }) => {
      const headers = { "user-agent": "Twitterbot/1.0" };
      const res = await request.get(path, { headers });
      const html = await res.text();
      expect(res.status()).toBe(200);
      expect(res.headers()["netlify-cdn-cache-control"]).toBe("no-store");
      expect(html).toContain(`<meta property="og:title" content="${title}">`);
      expect(html.length).toBeLessThan(3000);
      expect(html).not.toMatch(/<main|<table|<script/);
      // The image it names is one that answers.
      const image = /property="og:image" content="https?:\/\/[^/]+([^"]+)"/.exec(html)![1]!;
      const picture = await request.get(image, { headers });
      expect(picture.status()).toBe(200);
      expect(picture.headers()["content-type"]).toBe("image/png");
    });
  }

  test("a search engine is asked like anyone", async ({ request }) => {
    const headers = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" };
    expect((await request.get(BLOCK, { headers })).status()).toBe(403);
  });
});

test.describe("how the page looks and reads", () => {
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [1440, 900],
  ] as const) {
    test(`fits ${width}px, at rest and with its longest message`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.route("**/*", (route) =>
        route.request().method() === "POST" ? new Promise(() => {}) : route.continue(),
      );
      await page.goto(BLOCK);
      await expect(page.locator("#bar")).toHaveText("[########]");
      const shot = async (name: string) => {
        const path = info.outputPath(`human-check-${width}-${name}.png`);
        await page.screenshot({ path });
        await info.attach(name, { path, contentType: "image/png" });
        const overflow = await page.evaluate(() => {
          const { scrollWidth, clientWidth, scrollHeight, clientHeight } = document.documentElement;
          return [scrollWidth - clientWidth, scrollHeight - clientHeight];
        });
        expect(overflow, name).toEqual([0, 0]);
      };
      await shot("working");
      await page.evaluate((text) => {
        document.getElementById("status")!.textContent = text;
        document.getElementById("retry")!.hidden = false;
      }, CHECK_MESSAGES.moving);
      await shot("stopped");
      const button = await page.getByRole("button", { name: "try again" }).boundingBox();
      expect(button!.height).toBeGreaterThanOrEqual(44);
    });
  }

  test("passes axe, with a language, one heading and a spoken status", async ({ page }) => {
    await holdCheck(page);
    await page.goto(BLOCK);
    await expect(page.getByRole("status")).toHaveText(CHECK_MESSAGES.failed);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Checking your browser");
    await page.evaluate(
      readFileSync(join(process.cwd(), "node_modules/axe-core/axe.min.js"), "utf8"),
    );
    const violations = await page.evaluate(async () => {
      const { axe } = window as unknown as {
        axe: { run: () => Promise<{ violations: { id: string }[] }> };
      };
      return (await axe.run()).violations.map((violation) => violation.id);
    });
    expect(violations).toEqual([]);
  });

  test("wears the reader's theme and asks nothing of any other origin", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    const requested: string[] = [];
    page.on("request", (request) => requested.push(`${request.method()} ${request.url()}`));
    const accent = () =>
      page.locator(".logo").evaluate((element) => getComputedStyle(element).color);

    await page.route("**/*", (route) =>
      route.request().method() === "POST" ? new Promise(() => {}) : route.continue(),
    );
    await page.goto(BLOCK);
    await expect(page.locator("#bar")).toHaveText("[########]");
    const green = await accent();
    await page.evaluate(() => localStorage.setItem("theme", "violet"));
    await page.goto(BLOCK);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "violet");
    expect(await accent()).not.toBe(green);

    // The page, its answer, and nothing else: no font, icon, style or script to fetch.
    expect(new Set(requested.map((r) => r.replace(/https?:\/\/[^/]+/, "")))).toEqual(
      new Set([`GET ${BLOCK}`, `POST ${BLOCK}`]),
    );
    // The browser logs the 403 itself; a blocked script or style would be another line.
    expect(errors.filter((text) => !text.includes("403"))).toEqual([]);
  });

  test("holds still for a reader who asked for less motion", async ({ page }) => {
    await holdCheck(page);
    const animation = () =>
      page.locator(".logo").evaluate((el) => getComputedStyle(el, "::after").animationName);
    await page.goto(BLOCK);
    expect(await animation()).toBe("blink");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await animation()).toBe("none");
  });
});
