import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ShownTable } from "../src/domain";
import { EXCHANGES_TABLE, LARGEST_TABLE, POOLS_TABLE } from "../src/features/agent/testing/tables";

/**
 * Zeno's tables, laid out in the console and in the bubble from the narrowest phone to a desktop:
 * no figure is cut or scrolled out of sight, the page never scrolls sideways, and axe passes. A
 * malformed table is dropped and the answer still lands.
 */

const AGENT_ON = process.env.NEXT_PUBLIC_AGENT_ENABLED === "1";
const AXE = join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WIDTHS = [360, 375, 390, 414, 768, 1024, 1280] as const;

interface AxeWindow {
  axe: { run: (el: Element) => Promise<{ violations: { id: string; nodes: unknown[] }[] }> };
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

async function stubTables(page: Page, tables: readonly unknown[]) {
  await page.route("**/agent/ask", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: [
        sse("delta", { text: "The table shows them." }),
        ...tables.map((t) => sse("table", t)),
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

/** Text past the card's edges, and a table that would have to scroll. */
const escaping = (figure: Locator) =>
  figure.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const out = Array.from(el.querySelectorAll("td, th, p, button, a, figcaption"))
      .map((child) => ({ child, r: child.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5))
      .map(({ child }) => `"${child.textContent?.trim()}" leaves the card`);
    const table = el.querySelector("table")!;
    const room = table.parentElement!.clientWidth;
    if (table.scrollWidth > room + 1) out.push(`the table is ${table.scrollWidth}px in ${room}px`);
    return out;
  });

const TABLES: readonly [string, ShownTable][] = [
  ["exchanges", EXCHANGES_TABLE],
  ["pools", POOLS_TABLE],
  ["pools by reward", { ...POOLS_TABLE, request: { ...POOLS_TABLE.request, sort: "reward" } }],
  ["largest transactions", LARGEST_TABLE],
];

test.describe("Zeno's tables", () => {
  test.skip(!AGENT_ON, "NEXT_PUBLIC_AGENT_ENABLED is not set for this build");

  for (const [name, table] of TABLES) {
    test(`${name}: fits the console at every width`, async ({ page }) => {
      await stubTables(page, [table]);
      await page.setViewportSize({ width: WIDTHS[0], height: 800 });
      await page.goto("/ai-agent");
      await ask(page);
      const figure = page.getByRole("figure");
      await expect(figure.getByRole("table")).toBeVisible();
      await page.addScriptTag({ path: AXE });
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        expect(await escaping(figure), `${width}px`).toEqual([]);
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
    });

    test(`${name}: fits the bubble`, async ({ page }) => {
      await stubTables(page, [table]);
      await page.goto("/blocks");
      await page.getByRole("button", { name: "Ask Zeno about this page" }).click();
      const panel = page.getByRole("dialog", { name: "Ask Zeno" });
      await ask(panel);
      const figure = panel.getByRole("figure");
      await expect(figure.getByRole("table")).toBeVisible();
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await escaping(figure), `${width}px`).toEqual([]);
      }
    });
  }

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    test(`an answer opens at its question, not under its table, at ${viewport.width}px`, async ({
      page,
    }) => {
      await stubTables(page, [EXCHANGES_TABLE, POOLS_TABLE]);
      await page.setViewportSize(viewport);
      await page.goto("/ai-agent");
      for (const turn of [0, 1]) {
        await ask(page);
        await expect(page.getByRole("figure")).toHaveCount(2 * (turn + 1));
        await expect(page.getByText("The table shows them.").nth(turn)).toBeInViewport();
        await expect(page.locator("article").nth(turn).getByText("show me")).toBeInViewport();
      }
    });
  }

  test("a malformed table is dropped and the answer still lands", async ({ page }) => {
    await stubTables(page, [{ ...EXCHANGES_TABLE, rows: [{ id: "mtgox" }] }]);
    await page.goto("/ai-agent");
    await ask(page);
    await expect(page.getByText("The table shows them.")).toBeVisible();
    await expect(page.getByRole("figure")).toHaveCount(0);
  });
});
