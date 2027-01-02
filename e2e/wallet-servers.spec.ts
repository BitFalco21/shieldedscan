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
