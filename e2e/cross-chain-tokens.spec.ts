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

test("at 375px the page does not scroll sideways and the figures stay on screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/cross-chain/tokens?range=90d");
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // The table may scroll inside its panel below `lg`; here it must not need to: a figure behind
  // a sideways swipe is a figure a phone reader never sees.
  const excess = await page.evaluate(() => {
    const table = document.querySelector("main table")!;
    return table.getBoundingClientRect().width - table.parentElement!.clientWidth;
  });
  expect(excess).toBeLessThanOrEqual(1);
});
