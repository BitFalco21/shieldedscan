import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import * as cards from "../src/features/agent/testing/cards";

/**
 * Zeno's cards, laid out in the console and in the bubble from the narrowest phone to a desktop:
 * nothing leaves the card, no figure is split, the page never scrolls sideways, and axe passes.
 */

const AGENT_ON = process.env.NEXT_PUBLIC_AGENT_ENABLED === "1";
const AXE = join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WIDTHS = [360, 375, 390, 414, 768, 1024, 1280, 1440] as const;
const CARDS = Object.entries(cards);

interface AxeWindow {
  axe: { run: (el: Element) => Promise<{ violations: { id: string; nodes: unknown[] }[] }> };
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

async function stubCard(page: Page, card: unknown) {
  await page.route("**/agent/ask", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: [
        sse("delta", { text: "The card shows it." }),
        sse("card", card),
        sse("sources", { sources: [] }),
        sse("done", { stopReason: "complete" }),
      ].join(""),
    }),
  );
}

async function ask(scope: Page | Locator) {
  await scope.getByRole("textbox").fill("show me");
  await scope.getByRole("textbox").press("Enter");
}

/** What leaves the card's edges, and a ZEC figure broken over two lines. */
const faults = (figure: Locator) =>
  figure.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const all = Array.from(el.querySelectorAll("*"));
    const out = all
      .map((child) => ({ child, r: child.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 1 && (r.left < box.left - 0.5 || r.right > box.right + 0.5))
      .map(({ child }) => `"${child.textContent?.trim()}" leaves the card`);
    for (const e of all) {
      if (e.children.length > 0 || !/^[\d,.]+ ZEC$/.test(e.textContent ?? "")) continue;
      if (e.getClientRects().length > 1) out.push(`"${e.textContent}" is split`);
    }
    return out;
  });

test.describe("Zeno's cards", () => {
  test.skip(!AGENT_ON, "NEXT_PUBLIC_AGENT_ENABLED is not set for this build");

  for (const [name, card] of CARDS) {
    test(`${name}: fits the console and the bubble`, async ({ page }) => {
      await stubCard(page, card);
      await page.setViewportSize({ width: WIDTHS[0], height: 800 });
      await page.goto("/ai-agent");
      await ask(page);
      const figure = page.getByRole("figure");
      await expect(figure).toBeVisible();
      await page.addScriptTag({ path: AXE });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        expect(await faults(figure), `${width}px`).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `${width}px: the page scrolls sideways`).toBeLessThanOrEqual(0);
      }
      const violations = await figure.evaluate(async (fig) => {
        const { axe } = window as unknown as AxeWindow;
        return (await axe.run(fig)).violations.map((v) => `${v.id} (${v.nodes.length})`);
      });
      expect(violations).toEqual([]);

      await page.goto("/blocks");
      await page.getByRole("button", { name: "Ask Zeno about this page" }).click();
      const panel = page.getByRole("dialog", { name: "Ask Zeno" });
      await ask(panel);
      await expect(panel.getByRole("figure")).toBeVisible();
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await faults(panel.getByRole("figure")), `bubble, ${width}px`).toEqual([]);
      }
    });
  }

  test("the page asks for cards, and a malformed one is dropped with the answer kept", async ({
    page,
  }) => {
    await stubCard(page, { ...cards.BLOCK_CARD, txCount: 9 });
    await page.goto("/ai-agent");
    const sent = page.waitForRequest("**/agent/ask");
    await ask(page);
    expect((await sent).headers().accept).toBe("text/event-stream; cards=1");
    await expect(page.getByText("The card shows it.")).toBeVisible();
    await expect(page.getByRole("figure")).toHaveCount(0);
  });
});
