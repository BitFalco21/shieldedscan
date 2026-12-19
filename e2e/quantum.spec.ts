import { expect, test, type Page } from "@playwright/test";

/**
 * /quantum invariants beyond the whole-site sweeps: the shown parts of circulating supply add up
 * to the shown total, every live figure names its block or says it is a daily close, every source
 * opens in a new tab with no referrer, and nothing scrolls sideways or escapes its panel at phone
 * widths. The sweeps in `surface.ts` cover contrast, headings, values and off-origin requests.
 */

const num = (text: string) => Number(text.replace(/[^\d]/g, ""));

test.describe("/quantum", () => {
  test("the bar's parts add up to circulating supply, in ZEC and in percent", async ({ page }) => {
    await page.goto("/quantum");
    const hero = page.locator('section[aria-labelledby="quantum-held"]');
    const total = await hero.getByText(/ of circulating supply/).textContent();
    const circulating = num(/of ([\d,]+) ZEC/.exec(total ?? "")![1]!);
    const rows = hero.locator("[data-part]");
    const count = await rows.count();
    expect(count).toBeGreaterThanOrEqual(3);
    let zec = 0;
    let tenths = 0;
    for (let i = 0; i < count; i += 1) {
      const dds = rows.nth(i).locator("dd");
      zec += num((await dds.nth(0).textContent()) ?? "");
      tenths += num((await dds.nth(1).textContent()) ?? "");
    }
    expect(zec).toBe(circulating);
    expect(tenths).toBe(1000);
  });

  test("every live figure names its block, and the chart says it is daily closes", async ({
    page,
  }) => {
    await page.goto("/quantum");
    await expect(page.getByText(/Pool balances at block [\d,]+/)).toBeVisible();
    await expect(page.getByText(/The Ironwood pool, at block [\d,]+\./)).toBeVisible();
    await expect(page.getByText(/^daily closes since NU6\.3 \(28 Jul 2026\)$/)).toBeVisible();
  });

  test("the share chart draws its daily closes", async ({ page }) => {
    await page.goto("/quantum");
    const panel = page.locator("section.panel", {
      has: page.getByRole("heading", {
        name: "Ironwood's share of shielded value, Sprout excluded",
      }),
    });
    await expect(panel).toHaveCount(1);
    await expect(panel.getByText(/Not enough daily closes/)).toHaveCount(0);
    const chart = panel.locator('svg[role="img"]').first();
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute(
      "aria-label",
      /from [\d.]+% at the close of 28 Jul 2026 to/,
    );
    // A drawn line: at least one path with real geometry, not an empty frame.
    const longest = await chart.evaluate((svg) =>
      Math.max(
        ...Array.from(svg.querySelectorAll("path")).map((p) => p.getAttribute("d")?.length ?? 0),
      ),
    );
    expect(longest).toBeGreaterThan(100);
  });

  test("every source opens in a new tab with no referrer", async ({ page }) => {
    await page.goto("/quantum");
    const steps = page.locator("li[data-step]");
    expect(await steps.count()).toBe(6);
    const links = page.locator("li[data-step] a");
    expect(await links.count()).toBeGreaterThanOrEqual(6);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noreferrer");
      expect(await link.getAttribute("href")).toMatch(/^https:\/\//);
    }
  });

  test("the key split's rows add up to the total line, at a named block", async ({ page }) => {
    await page.goto("/quantum");
    const panel = page.locator("section.panel", {
      has: page.getByRole("heading", { name: "Public key on chain" }),
    });
    await expect(panel.getByText(/^block\s[\d,]+ · \d+\s\w{3}\s\d{4}$/)).toBeVisible();
    const table = panel.getByRole("table");
    const rows = table.getByRole("row");
    // A header, four parts and the total.
    await expect(rows).toHaveCount(6);
    let sum = 0;
    for (let i = 1; i <= 4; i += 1) {
      sum += num((await rows.nth(i).getByRole("cell").nth(0).textContent()) ?? "");
    }
    const total = num((await rows.nth(5).getByRole("cell").nth(0).textContent()) ?? "");
    expect(sum).toBe(total);
    await expect(
      panel.getByText(/^of transparent ZEC, at least [\d,]+ ZEC, sits at/),
    ).toBeVisible();
    await expect(page.getByText(/exposed to|at risk/i)).toHaveCount(0);
  });

  test("text in the chain sections stays at least 11px on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 900 });
    await page.goto("/quantum");
    const tooSmall = await page.evaluate(() => {
      const names = [
        "Public key on chain",
        "Post-quantum coins since NU8",
        "The cost of a quantum-safe spend",
      ];
      const panels = Array.from(document.querySelectorAll("section.panel")).filter((s) =>
        names.includes(s.querySelector("h2")?.textContent ?? ""),
      );
      const out: string[] = [];
      for (const panel of panels) {
        for (const el of Array.from(panel.querySelectorAll<HTMLElement>("*"))) {
          if (el.closest("svg")) continue;
          const own = Array.from(el.childNodes).some(
            (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
          );
          if (own && el.getBoundingClientRect().width > 0) {
            const size = parseFloat(getComputedStyle(el).fontSize);
            if (size < 11) out.push(`${size}px: ${el.textContent?.trim().slice(0, 40)}`);
          }
        }
      }
      return { panels: panels.length, out };
    });
    expect(tooSmall.panels).toBe(3);
    expect(tooSmall.out).toEqual([]);
  });

  test("its link previews as its own card, at 1200x630", async ({ page }) => {
    await page.goto("/quantum");
    const content = await page.locator('meta[property="og:image"]').first().getAttribute("content");
    expect(new URL(content!, page.url()).pathname).toBe("/quantum/card");
    const res = await page.request.get("/quantum/card");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("image/png");
    const png = Buffer.from(await res.body());
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
    expect(png.byteLength).toBeGreaterThan(5_000);
  });

  for (const width of [360, 375, 390, 414, 1440]) {
    test(`no sideways scroll and nothing outside its panel at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/quantum");
      await expectLaidOut(page);
    });
  }
});

/*
 * The fixture chain sits below NU7, where Sprout is still part of circulating supply. Mainnet is
 * past it: three bar parts, Sprout frozen and left out. `x-e2e-supply-height` (fixture builds with
 * `E2E_FAULTS=1` only) reads the same balances at a height past NU7, so that shape is laid out at
 * phone widths too.
 */
const PAST_NU7 = 3_553_405;

test.describe("/quantum past NU7", () => {
  test.beforeEach(async ({ page }) => {
    await page.setExtraHTTPHeaders({ "x-e2e-supply-height": String(PAST_NU7) });
  });

  test("draws three parts, and states Sprout as frozen and left out", async ({ page }) => {
    await page.goto("/quantum");
    await expect(page.getByText("Pool balances at block 3,553,405")).toBeVisible();
    const hero = page.locator('section[aria-labelledby="quantum-held"]');
    expect(
      await hero.locator("[data-part]").evaluateAll((rows) => rows.map((r) => r.dataset.part)),
    ).toEqual(["ironwood", "orchard-sapling", "transparent"]);
    await expect(hero.getByText(/and Sprout \(below\)\.$/)).toBeVisible();
    await expect(page.getByText("Frozen in Sprout")).toBeVisible();
    await expect(
      page.getByText(
        "Unspendable since NU7, block\u00a03,543,405. Not burned, and may never be re-enabled.",
      ),
    ).toBeVisible();
  });

  for (const width of [360, 375, 390, 414]) {
    test(`no sideways scroll and nothing outside its panel at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/quantum");
      await expect(page.getByText("Frozen in Sprout")).toBeVisible();
      await expectLaidOut(page);
    });
  }
});

/**
 * Once the chart has settled at this width: nothing scrolls sideways, nothing escapes its panel or
 * stat grid, no panel title touches its action, and the chart sits inside its panel at a readable
 * height.
 */
async function expectLaidOut(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  // The chart draws at a default frame until it has measured its own width after hydration;
  // measure the page once that settles, the way a reader sees it.
  await page.waitForFunction(
    () =>
      new Promise<boolean>((resolve) => {
        const size = () => {
          const svg = Array.from(document.querySelectorAll('svg[role="img"]')).find((el) =>
            el.getAttribute("aria-label")?.startsWith("Ironwood's share of shielded value"),
          );
          const r = svg?.getBoundingClientRect();
          return r ? `${r.width}x${r.height}` : "";
        };
        const before = size();
        setTimeout(() => resolve(before !== "" && size() === before), 400);
      }),
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const escaped = await page.evaluate(() => {
    const out: string[] = [];
    for (const panel of document.querySelectorAll("main .panel, main .stat-grid")) {
      const box = panel.getBoundingClientRect();
      for (const el of panel.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (getComputedStyle(el).position === "fixed") continue;
        if (el.closest(".sr-only")) continue;
        if (r.left < box.left - 0.5 || r.right > box.right + 0.5) {
          out.push(`${el.tagName}.${el.className} ${Math.round(r.left)}–${Math.round(r.right)}`);
        }
      }
    }
    return out;
  });
  expect(escaped).toEqual([]);
  // A panel's title and its action sit apart: side by side with a gap, or on separate lines.
  const touching = await page.evaluate(() => {
    const out: string[] = [];
    for (const header of document.querySelectorAll("main section.panel > header")) {
      const [title, action] = Array.from(header.children).map((c) => c.getBoundingClientRect());
      if (title === undefined || action === undefined) continue;
      const apart = action.left - title.right >= 8 || action.top >= title.bottom;
      if (!apart) out.push(header.textContent ?? "");
    }
    return out;
  });
  expect(touching).toEqual([]);
  // The chart is drawn at this width, inside its panel, and is not squashed flat.
  const chart = await page.evaluate(() => {
    const svg = Array.from(document.querySelectorAll('main section.panel svg[role="img"]')).find(
      (el) => el.getAttribute("aria-label")?.startsWith("Ironwood's share of shielded value"),
    );
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    const panel = svg.closest("section.panel")!.getBoundingClientRect();
    return {
      height: box.height,
      panelLeft: panel.left,
      panelRight: panel.right,
      left: box.left,
      right: box.right,
    };
  });
  expect(chart).not.toBeNull();
  expect(chart!.left).toBeGreaterThanOrEqual(chart!.panelLeft);
  expect(chart!.right).toBeLessThanOrEqual(chart!.panelRight);
  expect(chart!.height).toBeGreaterThan(100);
}
