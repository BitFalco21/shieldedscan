/**
 * The chart library and a chart's own page, in a real browser.
 *
 * Unit tests cover the filtering and the tables. These cover what only a browser proves: the
 * prerendered library hydrates and filters, a range survives a reload through the URL, the CSV
 * really downloads with the chart's own rows, and every card and link lands on a real page.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

test.describe("the chart library", () => {
  test("search and a category chip narrow the cards, and All restores them", async ({ page }) => {
    await page.goto("/charts");
    const cards = page.locator("main a[href^='/charts/']");
    const total = await cards.count();
    expect(total).toBeGreaterThan(5);

    await page.getByRole("searchbox", { name: "Search charts" }).fill("fee");
    await expect(cards).not.toHaveCount(total);
    for (const text of await cards.allTextContents()) expect(text.toLowerCase()).toContain("fee");

    await page.getByRole("searchbox", { name: "Search charts" }).fill("");
    await page.getByRole("button", { name: /^Mining \(\d+\)$/ }).click();
    for (const text of await cards.allTextContents()) expect(text).toContain("Mining");

    await page.getByRole("button", { name: `All (${total})` }).click();
    await expect(cards).toHaveCount(total);
  });

  test("every card opens its chart's page", async ({ page, request }) => {
    await page.goto("/charts");
    const hrefs = await page
      .locator("main a[href^='/charts/']")
      .evaluateAll((as) => as.map((a) => a.getAttribute("href")!));
    for (const href of hrefs) expect((await request.get(href)).status(), href).toBe(200);
  });
});

test.describe("a chart's own page", () => {
  test("the range lives in the URL, so a reload keeps it", async ({ page }) => {
    await page.goto("/charts/median-fee");
    await page.getByRole("button", { name: "90D" }).click();
    await expect(page).toHaveURL(/\/charts\/median-fee\?range=90d$/);
    await page.reload();
    await expect(page.getByRole("button", { name: "90D" })).toHaveAttribute("aria-pressed", "true");
  });

  test("the CSV downloads the plotted rows, headed by their units", async ({ page }) => {
    await page.goto("/charts/median-fee?range=30d");
    await expect(page.getByRole("button", { name: "30D" })).toHaveAttribute("aria-pressed", "true");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: /csv/i }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("shieldedscan-median-fee-30d.csv");
    const lines = readFileSync((await download.path())!, "utf8")
      .trimEnd()
      .split("\n");
    expect(lines[0]).toBe("day,fully_shielded_median_zat,mixed_median_zat,transparent_median_zat");
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines.slice(1)) expect(line).toMatch(/^\d{4}-\d{2}-\d{2},/);
  });

  test("names the public endpoint for its data, and suggests related charts", async ({ page }) => {
    await page.goto("/charts/median-fee");
    const api = page.getByRole("link", { name: "GET /v1/analytics/fees" });
    await expect(api).toHaveAttribute("href", "/api-docs#analytics-fees");
    await expect(page.getByText(/curl https:\/\/.+\/v1\/analytics\/fees/)).toBeVisible();
    // The command copies whole, exactly as shown.
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: /curl command/i }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      /^curl https:\/\/.+\/v1\/analytics\/fees$/,
    );
    const related = page.locator("section", { hasText: "Related charts" }).locator("a");
    await expect(related).toHaveCount(3);
  });
  // A windowed endpoint answers 400 without its window, so the command carries one, quoted.
  test("a windowed endpoint's command carries its required window", async ({ page }) => {
    await page.goto("/charts/pool-migrations");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: /curl command/i }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
      /^curl 'https:\/\/.+\/v1\/analytics\/migrations\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}'$/,
    );
  });
});

test.describe("a stacked chart's legend", () => {
  test("Tab reaches an item, Enter pins its band and fades the others, Enter again unpins", async ({
    page,
  }) => {
    await page.goto("/charts/transparent-coin-age");
    const items = page.locator("main ul button[aria-pressed]");
    await expect(items.first()).toBeVisible();
    // Tab from the top until focus lands in the legend, the way a keyboard reader gets there.
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press("Tab");
      const inLegend = await page.evaluate(
        () => document.activeElement?.matches("main ul button[aria-pressed]") ?? false,
      );
      if (inLegend) break;
    }
    const focused = page.locator("main ul button[aria-pressed]:focus");
    await expect(focused).toHaveCount(1);
    await expect(focused).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("Enter");
    await expect(focused).toHaveAttribute("aria-pressed", "true");
    const bands = page.locator("main svg path.chart-band");
    const count = await bands.count();
    expect(count).toBeGreaterThan(1);
    // Every band but the pinned one fades; the pin survives focus moving on.
    await expect(page.locator("main svg path.chart-band.opacity-15")).toHaveCount(count - 1);
    await page.keyboard.press("Tab");
    await expect(page.locator("main svg path.chart-band.opacity-15")).toHaveCount(count - 1);

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(focused).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("with a finger", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test("a tap on a chart reads the point under it, until a tap elsewhere", async ({ page }) => {
    await page.goto("/charts/transactions-by-kind");
    const chart = page.getByRole("group", { name: /use the arrow keys/i }).first();
    await chart.scrollIntoViewIfNeeded();
    const readout = chart.getByRole("status");
    // The keyboard's first and last points, to hold the tapped ones against.
    await chart.press("Home");
    const first = await readout.textContent();
    await chart.press("End");
    const last = await readout.textContent();
    expect(last).not.toBe(first);
    // A fresh page: focus left on the chart would hide a tap that only focuses it.
    await page.reload();
    await chart.scrollIntoViewIfNeeded();
    const box = (await chart.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.touchscreen.tap(box.x + box.width - 2, y);
    await page.waitForTimeout(400);
    await expect(readout).toHaveText(last!);
    await page.touchscreen.tap(box.x + 2, y);
    await expect(readout).toHaveText(first!);
    await page.getByRole("heading", { level: 1 }).tap();
    await expect(readout).toHaveCount(0);
  });
});
