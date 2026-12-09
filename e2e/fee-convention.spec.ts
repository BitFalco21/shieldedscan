import { expect, test, type Page } from "@playwright/test";

/**
 * Fees against ZIP 317 on its chart page: laid out at the phone widths and on a desktop, the era
 * caveat stated beside it, a readout that gives the counts a share rests on, no dollar figure, and
 * a month with nothing measured drawn as a gap rather than a 0%.
 */

const PATH = "/charts/fee-convention";
const ARIA = "Share of transactions per";

for (const width of [360, 375, 414, 1440]) {
  test(`draws the fee convention chart inside its panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(PATH);
    await expectLaidOut(page);
  });
}

test("states the era caveat and no dollar figure", async ({ page }) => {
  await page.goto(PATH);
  const main = page.locator("main");
  await expect(main.getByText(/not evidence of following it/).first()).toBeVisible();
  await expect(main.getByText(/3,590,000/).first()).toBeVisible();
  const chart = main.locator(`svg[role="img"][aria-label^="${ARIA}"]`);
  await expect(chart).toBeVisible();
  const figure = main.getByRole("group", { name: /arrow keys/i }).first();
  expect(await figure.innerText()).not.toMatch(/\$/);
});

test("the readout gives what each share rests on, monthly and daily", async ({ page }) => {
  await page.goto(PATH);
  await page.waitForLoadState("networkidle");
  const group = page.getByRole("group", { name: /arrow keys/i }).first();
  await group.focus();
  await page.keyboard.press("End");
  const monthly = await group.locator('[role="status"]').innerText();
  expect(monthly).toMatch(/\b(19|20)\d{2}\b/);
  expect(monthly).toMatch(/Measured/);
  expect(monthly).toMatch(/Unmeasured/);
  expect(monthly).toMatch(/%/);

  await page.getByRole("button", { name: "30D" }).click();
  await group.focus();
  await page.keyboard.press("End");
  const daily = await group.locator('[role="status"]').innerText();
  expect(daily).toMatch(/\d{4}-\d{2}-\d{2}/);
});

test("a month with nothing measured is a gap, never a 0%", async ({ page }) => {
  await page.goto(PATH);
  await page.waitForLoadState("networkidle");
  const group = page.getByRole("group", { name: /arrow keys/i }).first();
  await group.focus();
  await page.keyboard.press("Home");
  // Step to June 2017: the fixture month that holds only unmeasured transactions.
  let readout = "";
  for (let i = 0; i < 40; i += 1) {
    readout = await group.locator('[role="status"]').innerText();
    if (/jun 2017/i.test(readout)) break;
    await page.keyboard.press("ArrowRight");
  }
  expect(readout).toMatch(/jun 2017/i);
  expect(readout).not.toMatch(/0\.0%/);
  expect(readout).toMatch(/Unmeasured\s*1,035/);
});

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
    return {
      height: box.height,
      inside: box.left >= frame.left - 0.5 && box.right <= frame.right + 0.5,
    };
  }, ARIA);
  expect(chart).not.toBeNull();
  expect(chart!.inside).toBe(true);
  // The line charts keep their aspect: ~89px tall at 360px, as the other share charts are.
  expect(chart!.height).toBeGreaterThan(80);
}
