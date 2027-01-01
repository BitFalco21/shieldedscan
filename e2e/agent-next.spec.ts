import { expect, test, type Page } from "@playwright/test";
import { EXCHANGES_TABLE } from "../src/features/agent/testing/tables";

/**
 * The questions offered under a settled answer: they fit every width, one press asks, the question
 * asked is not offered again, and none shows while one is being edited.
 */

const AGENT_ON = process.env.NEXT_PUBLIC_AGENT_ENABLED === "1";
const WIDTHS = [360, 375, 390, 414, 768, 1280] as const;

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

async function stub(page: Page, done: object) {
  await page.route("**/agent/ask", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: [
        sse("delta", { text: "The table shows them." }),
        sse("table", EXCHANGES_TABLE),
        sse("sources", { sources: [] }),
        sse("done", done),
      ].join(""),
    }),
  );
}

const ask = async (page: Page) => {
  await page.goto("/ai-agent");
  await page.getByRole("textbox").fill("which exchanges hold the most ZEC?");
  await page.getByRole("textbox").press("Enter");
};

test.describe("the questions offered next", () => {
  test.skip(!AGENT_ON, "NEXT_PUBLIC_AGENT_ENABLED is not set for this build");

  test("fit every width, and one press asks", async ({ page }) => {
    await stub(page, { stopReason: "complete" });
    await ask(page);
    const next = page.getByRole("region", { name: "Ask next" });
    await expect(next.getByRole("button")).toHaveCount(3);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const over = await next.evaluate((el) =>
        [el, ...Array.from(el.querySelectorAll("button, span"))].some(
          (e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline",
        ),
      );
      expect(over, `${width}px`).toBe(false);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    }

    const first = next.getByRole("button").first();
    const question = (await first.innerText()).replace(/^>\s*/, "");
    await first.click();
    await expect(page.locator("[data-turns] article h2")).toHaveCount(2);
    await expect(page.locator("[data-turns] article h2").last()).toContainText(question);
    // One list, under the last answer only, and not with the question just asked.
    await expect(next).toHaveCount(1);
    await expect(next).not.toContainText(question);
  });

  test("are not there while a question is edited, or under an answer that failed", async ({
    page,
  }) => {
    await stub(page, { stopReason: "complete" });
    await ask(page);
    await page.getByRole("button", { name: /ask again/ }).waitFor({ state: "detached" });
    const next = page.getByRole("region", { name: "Ask next" });
    await expect(next).toBeVisible();
    await page.getByRole("button", { name: "edit", exact: true }).click();
    await expect(next).toHaveCount(0);

    await page.unroute("**/agent/ask");
    await stub(page, { stopReason: "complete", unanswered: true });
    await ask(page);
    await expect(page.getByText("couldn't answer")).toBeVisible();
    await expect(next).toHaveCount(0);
  });

  test("work from the keyboard in the bubble, and wait for the answer", async ({ page }) => {
    await stub(page, { stopReason: "complete" });
    await page.goto("/blocks");
    await page.getByRole("button", { name: "Ask Zeno about this page" }).click();
    const panel = page.getByRole("dialog", { name: "Ask Zeno" });
    await panel.getByRole("textbox").fill("which exchanges hold the most ZEC?");
    await panel.getByRole("textbox").press("Enter");
    const next = panel.getByRole("region", { name: "Ask next" });
    await expect(next.getByRole("button")).toHaveCount(3);

    // The next answer never comes, so the turn stays in flight.
    await page.unroute("**/agent/ask");
    await page.route("**/agent/ask", () => undefined);
    const first = next.getByRole("button").first();
    const question = (await first.innerText()).replace(/^>\s*/, "");
    await first.press("Enter");
    const newest = panel.locator("[data-turns] article h2").last();
    await expect(newest).toContainText(question);
    await expect(newest).toBeFocused();
    await expect(next).toHaveCount(0);

    await panel.getByRole("button", { name: /stop/i }).click();
    await expect(next).toHaveCount(0);
  });
});
