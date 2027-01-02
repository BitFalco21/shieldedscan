import { expect, test } from "@playwright/test";
import { settleLayout } from "./surface";

/** The fixture holds a server in every state, one with a long name and a port. */
for (const width of [360, 375, 390, 414, 768, 1024, 1280]) {
  test(`/wallet-servers keeps every row inside its panel at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/wallet-servers");
    await settleLayout(page);
    const escapes = await page.evaluate(() => {
      const out: string[] = [];
      const root = document.documentElement;
      if (root.scrollWidth > root.clientWidth) out.push(`page scrolls: ${root.scrollWidth}`);
      for (const panel of Array.from(document.querySelectorAll("main .panel"))) {
        const box = panel.getBoundingClientRect();
        for (const el of Array.from(panel.querySelectorAll("*"))) {
          const r = el.getBoundingClientRect();
          if (r.width > 1 && (r.right > box.right + 0.5 || r.left < box.left - 0.5))
            out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? "").slice(0, 30)}"`);
        }
      }
      return out;
    });
    expect(escapes).toEqual([]);
  });
}

test("the name comes before its bars, at both layouts", async ({ page }) => {
  await page.goto("/wallet-servers");
  const row = page.locator('[data-server="order.example"]');
  const at = async () => {
    const [name, bars] = [
      await row.getByRole("heading").boundingBox(),
      await row.getByRole("img").boundingBox(),
    ];
    return { name: name!, bars: bars! };
  };
  await page.setViewportSize({ width: 1280, height: 800 });
  const wide = await at();
  expect(wide.name.x + wide.name.width).toBeLessThanOrEqual(wide.bars.x);
  await page.setViewportSize({ width: 390, height: 800 });
  const narrow = await at();
  expect(narrow.name.y + narrow.name.height).toBeLessThanOrEqual(narrow.bars.y);
});

const RESULT: Record<string, RegExp> = {
  "short.example": /^\d+ \w+, \d\d:\d\d UTC\s*Result\s*(complete|warning)$/,
  "silent.example": /^\d+ \w+, \d\d:\d\d UTC\s*Result\s*no answer$/,
  // Added during the day: the older checks ran without it.
  "new.example": /^\d+ \w+, \d\d:\d\d UTC\s*Result\s*(none|complete)$/,
};

/** At the ends and around the middle, where a readout beside its line would stick out. */
for (const width of [360, 390, 1280]) {
  test(`pointing at a bar says its time and result, inside the page, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/wallet-servers");
    await settleLayout(page);
    for (const [host, result] of Object.entries(RESULT)) {
      const row = page.locator(`[data-server="${host}"]`);
      const bars = row.getByRole("img");
      await bars.scrollIntoViewIfNeeded();
      const box = (await bars.boundingBox())!;
      for (const part of [0.01, 0.3, 0.49, 0.51, 0.7, 0.99]) {
        await page.mouse.move(box.x + box.width * part, box.y + box.height / 2);
        const readout = row.getByRole("status");
        await expect(readout).toHaveText(result);
        const r = (await readout.boundingBox())!;
        expect(r.x).toBeGreaterThanOrEqual(box.x - 0.5);
        expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
        // Two lines and no more: the time and its "UTC" stay together.
        expect(r.height).toBeLessThan(64);
        expect(r.y).toBeGreaterThanOrEqual(box.y + box.height);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
        ).toBeLessThanOrEqual(0);
      }
    }
  });
}

test("an hour without a check says so, and its neighbours keep their own result", async ({
  page,
}) => {
  await page.goto("/wallet-servers");
  await settleLayout(page);
  const row = page.locator('[data-server="complete.example"]');
  const strip = row.getByRole("img");
  await strip.scrollIntoViewIfNeeded();
  const y = (await strip.boundingBox())!.y + 8;
  const centres = await strip
    .locator("rect")
    .evaluateAll((bars) =>
      bars.map((b) => b.getBoundingClientRect()).map((r) => r.x + r.width / 2),
    );
  const steps = centres.slice(1).map((x, i) => x - centres[i]!);
  const gap = steps.indexOf(Math.max(...steps));
  const [before, after] = [centres[gap]!, centres[gap + 1]!];
  const reads = async (x: number, text: RegExp) => {
    await page.mouse.move(x, y);
    await expect(row.getByRole("status")).toHaveText(text);
  };
  const ran = /^\d+ \w+, \d\d:\d\d UTC\s*Result\s*complete$/;
  await reads(before, ran);
  await reads((before + after) / 2, /, about \d\d:\d\d UTC\s*Result\s*none$/);
  await reads(after, ran);
});

test.describe("with a finger", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

  test("a tap on a bar stays until the next one elsewhere", async ({ page }) => {
    await page.goto("/wallet-servers");
    await settleLayout(page);
    const row = page.locator('[data-server="short.example"]');
    const bars = row.getByRole("img");
    await bars.scrollIntoViewIfNeeded();
    const box = (await bars.boundingBox())!;
    const readout = page.getByRole("status").filter({ hasText: "Result" });
    await page.touchscreen.tap(box.x + box.width * 0.98, box.y + 8);
    await expect(readout).toHaveText(/warning$/);
    await page.waitForTimeout(400);
    await expect(readout).toHaveText(/warning$/);
    await page.touchscreen.tap(box.x + box.width * 0.5, box.y + 8);
    await expect(readout).toHaveText(/complete$/);
    await page.getByText(/^One bar per check/).tap();
    await expect(readout).toHaveCount(0);
  });
});
