import { expect, test } from "@playwright/test";
import { settleLayout } from "./surface";

test.skip(
  process.env.NEXT_PUBLIC_ZERO_INDEXER_HUB !== "1",
  "NEXT_PUBLIC_ZERO_INDEXER_HUB is not set for this build",
);

/**
 * The hub-attestation tab on phones: the page never scrolls sideways and nothing escapes the card
 * at the four common widths, with the 96-hex measurement the widest thing in it. Plus the matched
 * card, whose headline is green only because all three verdicts hold (the component tests cover
 * every other state).
 */

for (const width of [360, 375, 390, 414]) {
  test(`/network/attestations holds together at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/network/attestations");
    await settleLayout(page);
    const escapes = await page.evaluate(() => {
      const card = document.querySelector("[data-attestation-headline]")!.closest(".panel")!;
      const box = card.getBoundingClientRect();
      const out: string[] = [];
      if (document.documentElement.scrollWidth > document.documentElement.clientWidth) {
        out.push(`page scrolls: ${document.documentElement.scrollWidth}`);
      }
      if (box.right > document.documentElement.clientWidth) out.push(`card right ${box.right}`);
      for (const el of Array.from(card.querySelectorAll("*"))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.right > box.right + 0.5 || r.left < box.left - 0.5) {
          out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? "").slice(0, 30)}"`);
        }
      }
      return out;
    });
    expect(escapes).toEqual([]);
  });
}

test("the headline says the code matched our rebuild, in the accent colour", async ({ page }) => {
  await page.goto("/network/attestations");
  const headline = page.locator("[data-attestation-headline]");
  await expect(headline).toContainText("running the public code we rebuilt");
  const [colour, accent] = await headline.evaluate((el) => [
    getComputedStyle(el).color,
    getComputedStyle(document.querySelector("h2.text-green")!).color,
  ]);
  expect(colour).toBe(accent);
  await expect(page.getByRole("link", { name: "attestations" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});
