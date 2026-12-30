import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * The model named in the ask box, and picking the effort: a menu on a wide page, a sheet on a phone,
 * and the choice in the request and under the answer.
 *
 * Skipped unless the build enables the agent.
 */

const AGENT_ON = process.env.NEXT_PUBLIC_AGENT_ENABLED === "1";
const AXE = join(process.cwd(), "node_modules/axe-core/axe.min.js");

interface AxeWindow {
  axe: { run: (el: Element) => Promise<{ violations: { id: string; help: string }[] }> };
}

const effort = (page: Page) => page.getByRole("button", { name: /^Effort:/ });
const option = (page: Page, name: RegExp) => page.getByRole("menuitemradio", { name });

/** The host answers as whatever it was asked to be, the way the real one does. */
async function stubAgent(page: Page): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/agent/ask", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    bodies.push(body);
    const events = [
      ["model", { model: body.model ?? "deepseek", effort: body.effort ?? "auto" }],
      ["delta", { text: "An answer." }],
      ["done", { stopReason: "complete" }],
    ] as const;
    await route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join(""),
    });
  });
  return bodies;
}

async function violations(page: Page): Promise<string[]> {
  await page.addScriptTag({ path: AXE });
  return page.locator("dialog[open]").evaluate(async (el) => {
    const { axe } = window as unknown as AxeWindow;
    return (await axe.run(el)).violations.map((v) => `${v.id}: ${v.help}`);
  });
}

test.describe("the model and the effort picker", () => {
  test.skip(!AGENT_ON, "the agent is off in this build");

  test("the choice goes with the question, and the answer says who gave it", async ({ page }) => {
    const bodies = await stubAgent(page);
    await page.goto("/ai-agent");
    await expect(page.getByText("DeepSeek V4.1 Flash TEE")).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Model|DeepSeek)/ })).toHaveCount(0);
    await effort(page).click();
    await option(page, /^max/).click();
    await page.getByLabel(/Ask a question/i).fill("what is the tip?");
    await page.getByRole("button", { name: "send" }).click();
    await expect(page.getByText("DeepSeek V4.1 Flash TEE · max")).toBeVisible();
    expect(bodies[0]).toMatchObject({ effort: "max" });
  });

  test("the keyboard opens, moves, picks and backs out", async ({ page }) => {
    await page.goto("/ai-agent");
    await effort(page).focus();
    await page.keyboard.press("Enter");
    await expect(option(page, /^auto/)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(effort(page)).toHaveAccessibleName("Effort: low");
    await expect(effort(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await page.keyboard.press("Escape");
    await expect(option(page, /./)).toHaveCount(0);
    await expect(effort(page)).toHaveAccessibleName("Effort: low");
    await expect(effort(page)).toBeFocused();
  });

  test("a press elsewhere closes the menu", async ({ page }) => {
    await page.goto("/ai-agent");
    await effort(page).click();
    await expect(option(page, /^xhigh/)).toBeVisible();
    expect(await violations(page)).toEqual([]);
    await page.getByRole("heading", { level: 1 }).click();
    await expect(option(page, /^xhigh/)).toHaveCount(0);
  });

  for (const width of [360, 414]) {
    test(`at ${width}px it is a sheet across the bottom of the screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await page.goto("/ai-agent");
      await effort(page).click();
      const sheet = page.locator("dialog[open]");
      await expect
        .poll(async () => {
          const box = await sheet.boundingBox();
          return box && [box.x, box.width, Math.round(box.y + box.height)];
        })
        .toEqual([0, width, 740]);
      expect(await violations(page)).toEqual([]);
      // On the page behind it.
      await page.mouse.click(width / 2, 60);
      await expect(sheet).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    });
  }

  test("Escape in the bubble closes the menu and leaves the panel", async ({ page }) => {
    await page.goto("/mining");
    await page.getByRole("button", { name: "Ask Zeno about this page" }).click();
    const panel = page.getByRole("dialog", { name: "Ask Zeno" });
    await effort(page).click();
    await expect(option(page, /^xhigh/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(option(page, /^xhigh/)).toHaveCount(0);
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  });
});
