import { expect, test } from "@playwright/test";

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

  for (const width of [360, 375, 390, 414, 1440]) {
    test(`no sideways scroll and nothing outside its panel at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/quantum");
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
              out.push(
                `${el.tagName}.${el.className} ${Math.round(r.left)}–${Math.round(r.right)}`,
              );
            }
          }
        }
        return out;
      });
      expect(escaped).toEqual([]);
      // The chart is drawn at this width, inside its panel, and is not squashed flat.
      const chart = await page.evaluate(() => {
        const svg = Array.from(
          document.querySelectorAll('main section.panel svg[role="img"]'),
        ).find((el) =>
          el.getAttribute("aria-label")?.startsWith("Ironwood's share of shielded value"),
        );
        if (!svg) return null;
        const box = svg.getBoundingClientRect();
        const panel = svg.closest("section.panel")!.getBoundingClientRect();
        return {
          width: box.width,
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
      console.log(
        `quantum chart at ${width}px: ${Math.round(chart!.width)}×${Math.round(chart!.height)} in a panel ${Math.round(chart!.panelRight - chart!.panelLeft)} wide`,
      );
    });
  }
});
