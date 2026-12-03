/**
 * The then / now dollar toggle.
 *
 * A dollar figure beside a public amount is priced at its own day by default; a chip flips it to
 * today's value of the same ZEC. These tests hold the rules a unit test cannot: the chip appears
 * only after hydration, flips only its own value or column, is stored nowhere, and a reader
 * without JavaScript gets exactly the old figure and no control.
 *
 * The fixture chain's daily price differs from its live price on purpose, so every fixture row is
 * a past day where then and now differ.
 */

import { expect, test, type Page } from "@playwright/test";

const CHIP = /instead of then/;

/** The text of every cell in one column of the list table, by its header's label. */
async function columnText(page: Page, label: string): Promise<string[]> {
  const index = await page
    .locator("table thead th")
    .evaluateAll(
      (ths, wanted) => ths.findIndex((th) => (th.textContent ?? "").startsWith(wanted)),
      label,
    );
  expect(index, `no ${label} column`).toBeGreaterThanOrEqual(0);
  return page
    .locator("table tbody tr")
    .evaluateAll((rows, i) => rows.map((row) => row.children[i]?.textContent ?? ""), index);
}

async function assertNothingStored(page: Page) {
  const stored = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    cookie: document.cookie,
  }));
  expect(stored).toEqual({ local: [], session: [], cookie: "" });
}

test.describe("then / now on /txs", () => {
  test("the FEE header flips the FEE column only, and resets on reload", async ({ page }) => {
    await page.goto("/txs");
    const header = page.getByRole("columnheader", { name: /FEE/ });
    const chip = header.getByRole("button", { name: /instead of then/ });
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(chip).toHaveText("then");

    const fees = await columnText(page, "FEE");
    const values = await columnText(page, "VALUE");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(chip).toHaveText("now");
    const flipped = await columnText(page, "FEE");
    expect(flipped).not.toEqual(fees);
    // A row with no dollar figure stays without one.
    for (const [i, cell] of fees.entries()) {
      expect(cell.includes("$"), `row ${i}`).toBe(flipped[i]!.includes("$"));
    }
    expect(await columnText(page, "VALUE")).toEqual(values);
    await assertNothingStored(page);

    await page.reload();
    await expect(
      page.getByRole("columnheader", { name: /FEE/ }).getByRole("button", { name: CHIP }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(await columnText(page, "FEE")).toEqual(fees);
  });
});

test.describe("then / now on /tx", () => {
  test("each priced value carries its own chip", async ({ page }) => {
    await page.goto("/txs");
    // The first row with a public value (VALUE is the fourth column): its page prices that value
    // on its own day. A fee alone can be under a cent at both prices and offer no chip.
    const href = await page.locator("table tbody tr").evaluateAll((rows) =>
      rows
        .find((row) => /\d/.test(row.children[3]?.textContent ?? ""))
        ?.querySelector('a[href^="/tx/"]')
        ?.getAttribute("href"),
    );
    expect(href).toBeTruthy();
    await page.goto(href!);
    const chips = page.getByRole("button", { name: CHIP });
    await expect(chips.first()).toBeVisible();
    const count = await chips.count();
    const before = await page.locator("main").innerText();

    await chips.first().click();
    await expect(chips.first()).toHaveAttribute("aria-pressed", "true");
    await expect(chips.first()).toHaveAttribute("title", "today's value of this amount");
    expect(await page.locator("main").innerText()).not.toEqual(before);
    // The others stay on their own day.
    for (let i = 1; i < count; i += 1) {
      await expect(chips.nth(i)).toHaveAttribute("aria-pressed", "false");
      await expect(chips.nth(i)).toHaveAttribute("title", /^ZEC price on /);
    }
    await assertNothingStored(page);
  });
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("/txs shows the day's figures and no control", async ({ page }) => {
    await page.goto("/txs");
    const fees = await columnText(page, "FEE");
    expect(fees.some((cell) => cell.includes("$"))).toBe(true);
    await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0);
  });
});
