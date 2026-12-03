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
    // At least two, or "the others stay" below would pass over nothing.
    expect(count).toBeGreaterThanOrEqual(2);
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

test.describe("then / now stays inside the page on a phone", () => {
  test.use({ viewport: { width: 360, height: 800 } });

  // A migration: its sentence prices the amount mid-line, where an unbreakable run of amount,
  // figure and chip once pushed the page sideways.
  test("/tx/ea0a65f6… keeps every chip inside its panel", async ({ page }) => {
    await page.goto(`/tx/ea0a65f6${"0".repeat(56)}`);
    const chips = page.getByRole("button", { name: CHIP });
    await expect(chips.first()).toBeVisible();
    const outside = await chips.evaluateAll((buttons) =>
      buttons.flatMap((button) => {
        const box = button.getBoundingClientRect();
        const panel = button.closest(".panel")!.getBoundingClientRect();
        return box.left < panel.left || box.right > panel.right
          ? [
              `${button.getAttribute("aria-label")}: ${box.left}-${box.right} in ${panel.left}-${panel.right}`,
            ]
          : [];
      }),
    );
    expect(outside).toEqual([]);
    const scroll = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(scroll).toBe(0);
  });
});

test.describe("then / now on /blocks", () => {
  test("the FEES header carries the chip", async ({ page }) => {
    await page.goto("/blocks");
    const chip = page.getByRole("columnheader", { name: "FEES" }).getByRole("button");
    await expect(chip).toHaveText("then");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("then / now on a cross-chain transfer", () => {
  test("only the Zcash leg's swap figure flips", async ({ page }) => {
    await page.goto("/cross-chain");
    const href = await page
      .locator('table tbody a[href^="/cross-chain/"]')
      .first()
      .getAttribute("href");
    expect(href).toBeTruthy();
    await page.goto(href!);
    const chips = page.getByRole("button", { name: /instead of at swap/ });
    await expect(chips).toHaveCount(1);
    const chip = chips.first();
    await expect(chip).toHaveText("at swap");
    await expect(chip).toHaveAttribute("aria-label", /^Zcash leg in dollars/);
    const leg = page.locator("main div.flex-1").filter({ has: chip });
    await expect(leg).toContainText("ZEC");
    const before = await leg.innerText();
    await chip.click();
    await expect(chip).toHaveText("now");
    expect(await leg.innerText()).not.toEqual(before);
    // The figure labelled as the swap's own stays the swap's.
    await expect(page.getByText("VALUE AT SWAP")).toBeVisible();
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

  // The room a chip will take is held only where scripting runs; here there is no gap.
  test("/tx holds no room for a chip that will never come", async ({ page }) => {
    await page.goto(`/tx/e09a44f7c21b88e0d3a6${"0".repeat(44)}`);
    const marked = page.locator("[data-usd-chip]");
    expect(await marked.count()).toBeGreaterThan(0);
    const reserved = await marked.evaluateAll((spans) =>
      spans.map((span) => getComputedStyle(span, "::after").content),
    );
    for (const content of reserved) expect(content).toBe("none");
    await expect(page.getByRole("button", { name: CHIP })).toHaveCount(0);
  });
});

test.describe("before the chip lands", () => {
  // Measured, not assumed: the room held before hydration is the chip's, so nothing moves.
  test("/tx does not shift when its chips appear", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.addInitScript(() => {
      const w = window as unknown as { __cls: number };
      w.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & {
          value: number;
          hadRecentInput: boolean;
        })[]) {
          if (!entry.hadRecentInput) w.__cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    await page.goto(`/tx/e09a44f7c21b88e0d3a6${"0".repeat(44)}`);
    await expect(page.getByRole("button", { name: CHIP }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    const cls = await page.evaluate(() => (window as unknown as { __cls: number }).__cls);
    expect(cls).toBeLessThan(0.05);
  });
});
