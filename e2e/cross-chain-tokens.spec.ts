import { expect, test } from "@playwright/test";

/**
 * The tokens tab: a token's chains open and close from its own checkbox, with JavaScript or
 * without, and an unnamed contract is never drawn as its chain's coin.
 */
for (const javaScriptEnabled of [true, false]) {
  test.describe(`with JavaScript ${javaScriptEnabled ? "on" : "off"}`, () => {
    test.use({ javaScriptEnabled });

    test("a token's chains open and close from its row", async ({ page }) => {
      await page.goto("/cross-chain/tokens?range=90d");
      const usdt = page.locator('tbody[data-token="USDT"]');
      const chains = usdt.locator("tr[data-token-chain]");
      // Open at rest: the stablecoins show the idea without a click.
      await expect(chains.first()).toBeVisible();
      await usdt.getByRole("checkbox").click();
      await expect(chains.first()).toBeHidden();

      const eth = page.locator('tbody[data-token="ETH"]');
      await expect(eth.locator("tr[data-token-chain]").first()).toBeHidden();
      await eth.getByRole("checkbox").click();
      await expect(eth.locator("tr[data-token-chain]").first()).toBeVisible();
      // The name is the toggle's label, so it is the target too.
      await eth.locator("label").click();
      await expect(eth.locator("tr[data-token-chain]").first()).toBeHidden();
    });
  });
}

test("an unnamed contract reads as unidentified, its chain named only as where it sat", async ({
  page,
}) => {
  await page.goto("/cross-chain/tokens?range=90d");
  const unidentified = page.locator('tbody[data-token="unidentified"]');
  await expect(unidentified.locator("th").first()).toContainText("unidentified token");
  await unidentified.getByRole("checkbox").check();
  await expect(unidentified.locator('tr[data-token-chain="SOL"]')).toContainText("on Solana");
  // The placeholder label never reaches the page.
  await expect(page.locator("main")).not.toContainText(/\b[A-Z]+ asset\b/);
});

for (const width of [360, 375, 414]) {
  for (const range of ["90d", "all"]) {
    test(`at ${width}px on ${range} the page does not scroll sideways and the figures stay on screen`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/cross-chain/tokens?range=${range}`);
      await page.evaluate(() => document.fonts.ready);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      // The table may scroll inside its panel below `lg`; here it must not need to: a figure
      // behind a sideways swipe is a figure a phone reader never sees.
      const excess = await page.evaluate(() => {
        const table = document.querySelector("main table")!;
        return table.getBoundingClientRect().width - table.parentElement!.clientWidth;
      });
      expect(excess).toBeLessThanOrEqual(1);
    });
  }
}

test("the cross-chain tabs sit on one row from a 360px phone up", async ({ page }) => {
  for (const width of [360, 375, 390, 414]) {
    await page.setViewportSize({ width, height: 800 });
    for (const tab of ["", "/flows", "/protocols", "/tokens"]) {
      await page.goto(`/cross-chain${tab}`);
      await page.evaluate(() => document.fonts.ready);
      const rows = await page.evaluate(() => {
        const tops = [...document.querySelectorAll("nav.tabs a")].map(
          (a) => a.getBoundingClientRect().top,
        );
        return new Set(tops.map((t) => Math.round(t))).size;
      });
      expect(rows, `${width}px /cross-chain${tab}`).toBe(1);
    }
  }
});

test("pointing at a kind fades the others in both bars and the legend, and back", async ({
  page,
}) => {
  await page.goto("/cross-chain/tokens?range=90d");
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => Number(getComputedStyle(el).opacity));
  const kinds = ["native", "stable", "token", "unidentified"];

  // Every kind's rule: its own entry stays lit, every other entry fades.
  for (const kind of kinds) {
    await page.locator(`[data-kind-legend="${kind}"]`).hover();
    await expect.poll(() => opacity(`[data-kind-legend="${kind}"]`)).toBe(1);
    for (const other of kinds.filter((k) => k !== kind)) {
      await expect.poll(() => opacity(`[data-kind-legend="${other}"]`)).toBeLessThan(0.5);
    }
  }

  // A bar part points the other way: the parts of other kinds fade in both bars.
  const native = 'svg[data-kind-bar="leaving"] rect[data-kind="native"]';
  const stable = 'svg[data-kind-bar="arriving"] rect[data-kind="stable"]';
  await page.locator(native).hover();
  await expect.poll(() => opacity('[data-kind-legend="native"]')).toBe(1);
  await expect.poll(() => opacity(stable)).toBeLessThan(0.5);

  await page.mouse.move(0, 0);
  await expect.poll(() => opacity(stable)).toBe(1);
  await expect.poll(() => opacity('[data-kind-legend="native"]')).toBe(1);
});
