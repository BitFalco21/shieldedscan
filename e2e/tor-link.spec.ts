/** The footer's way to the onion address: to the section that states it, not to the address. */

import { expect, test } from "@playwright/test";

test("the footer's tor link brings the onion address into view", async ({ page }) => {
  await page.goto("/about");
  await page.locator("footer").getByRole("link", { name: "tor", exact: true }).click();
  await expect(page).toHaveURL(/\/privacy#tor$/);
  const section = page.locator("#tor");
  await expect(section).toBeInViewport();
  await expect(section.getByRole("link", { name: /^[a-z2-7]{56}\.onion$/ })).toBeVisible();
  await expect(section.getByRole("button", { name: "Copy onion address" })).toBeVisible();
});
