import { expect, test, type Page } from "@playwright/test";

/**
 * The country record over time: on `/network/health` beside the hosting chart, and on its own
 * chart page. Laid out at the phone widths and on a desktop: nothing scrolls sideways, the chart
 * sits inside its panel at a readable height, the unplaced band is named, and no address reaches
 * the DOM.
 */

const ARIA = "Share of each day's answering nodes by country";
const IPV4 = /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/;

for (const path of ["/network/health", "/charts/node-countries"]) {
  test.describe(path, () => {
    for (const width of [360, 375, 390, 414, 1440]) {
      test(`draws the country record inside its panel at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expectLaidOut(page);
      });
    }

    test("names the unplaced band and carries no address", async ({ page }) => {
      await page.goto(path);
      const chart = page.locator(`svg[role="img"][aria-label^="${ARIA}"]`);
      await expect(chart).toBeVisible();
      const panel = page.locator("main").filter({ has: chart });
      await expect(panel.getByText("unplaced", { exact: true }).first()).toBeVisible();
      const html = await page.locator("main").evaluate((el) => el.outerHTML);
      expect(html).not.toMatch(IPV4);
      expect(html).not.toMatch(/\.onion\b/i);
    });
  });
}

/** Once the chart has measured its width: no sideways scroll, and the chart within its panel. */
async function expectLaidOut(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    (aria) =>
      new Promise<boolean>((resolve) => {
        const size = () => {
          const svg = Array.from(document.querySelectorAll('svg[role="img"]')).find((el) =>
            el.getAttribute("aria-label")?.startsWith(aria),
          );
          const r = svg?.getBoundingClientRect();
          return r ? `${r.width}x${r.height}` : "";
        };
        const before = size();
        setTimeout(() => resolve(before !== "" && size() === before), 400);
      }),
    ARIA,
  );
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const chart = await page.evaluate((aria) => {
    const svg = Array.from(document.querySelectorAll('main svg[role="img"]')).find((el) =>
      el.getAttribute("aria-label")?.startsWith(aria),
    );
    const panel = svg?.closest("section.panel, figure, article");
    if (!svg || !panel) return null;
    const box = svg.getBoundingClientRect();
    const frame = panel.getBoundingClientRect();
    // Every legend entry and readout row inside the panel stays inside it too.
    const escaped = Array.from(panel.querySelectorAll("*"))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && (r.left < frame.left - 0.5 || r.right > frame.right + 0.5));
    return {
      height: box.height,
      inside: box.left >= frame.left - 0.5 && box.right <= frame.right + 0.5,
      escaped: escaped.length,
    };
  }, ARIA);
  expect(chart).not.toBeNull();
  expect(chart!.inside).toBe(true);
  expect(chart!.escaped).toBe(0);
  expect(chart!.height).toBeGreaterThan(100);
}
