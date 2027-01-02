import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import * as cards from "../src/features/agent/testing/cards";
import * as tables from "../src/features/agent/testing/tables";
import { CHARTS } from "../src/features/charts/catalog";
import { CHART_CASES, chartFor } from "./agent-chart-cases";

/**
 * Saving a chart, a table or a card as an image, for every chart page and every form of answer.
 *
 * The sheet an image is drawn from lives for a moment and off screen, so it is measured as it is
 * added: nothing may leave its edges, and it must be the default green under any theme. The painter
 * itself refuses what it cannot draw, so a file that arrives is a whole picture.
 */

const AGENT_ON = process.env.NEXT_PUBLIC_AGENT_ENABLED === "1";
/** Keeps every image in this folder, to look at. */
const KEEP = process.env.SHARE_IMAGES_DIR;

interface Sheet {
  text: string;
  background: string;
  faults: string[];
  /** Its words as laid out, a paragraph or a drawing's label each, without spaces. */
  words: string[];
}
/** `painted` is every letter put on the canvas, in order, without spaces. */
type SheetWindow = typeof window & { sheets: Sheet[]; painted: string };

/** Notes every sheet the page lays out. */
async function watchSheets(page: Page) {
  await page.addInitScript(() => {
    const seen: Sheet[] = [];
    const w = window as unknown as SheetWindow;
    w.sheets = seen;
    w.painted = "";
    const bare = (text: string) => text.replace(/\s/g, "");
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      if (Number.isFinite(x) && Number.isFinite(y)) w.painted += bare(text);
      fillText.call(this, text, x, y);
    };
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((c) => [...c.addedNodes])) {
        const sheet = node instanceof Element ? node.querySelector(".share-frame") : null;
        if (sheet === null) continue;
        const box = sheet.getBoundingClientRect();
        const inner = { left: box.left + 21, right: box.right - 21 };
        seen.push({
          text: sheet.textContent,
          words: [...sheet.querySelectorAll("p:not(.microlabel), svg text")].map((el) =>
            bare(el.textContent),
          ),
          background: getComputedStyle(sheet).backgroundColor,
          faults: [...sheet.querySelectorAll("p, span, text")]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && (r.left < inner.left || r.right > inner.right);
            })
            .map((el) => `"${el.textContent}" leaves the sheet`),
        });
      }
    }).observe(document, { childList: true, subtree: true });
  });
}

/** Presses "png" and checks the file is a 1500 px wide PNG drawn from a sound sheet. */
async function saveImage(page: Page, name: string): Promise<Sheet> {
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "png" }).first().click();
  const file = readFileSync(await (await download).path());
  expect(file.subarray(1, 4).toString(), name).toBe("PNG");
  expect(file.readUInt32BE(16), `${name}: width`).toBe(1500);
  if (KEEP) {
    mkdirSync(KEEP, { recursive: true });
    writeFileSync(`${KEEP}/${name.replace(/[^\w-]+/g, "_")}.png`, file);
  }
  const { sheets, painted } = await page.evaluate(() => {
    const { sheets, painted } = window as unknown as SheetWindow;
    return { sheets, painted };
  });
  const sheet = sheets.at(-1)!;
  expect(sheet.words.length, `${name}: words`).toBeGreaterThan(3);
  expect(
    sheet.words.filter((w) => !painted.includes(w)),
    `${name}: words left out of the image`,
  ).toEqual([]);
  // What is true on the page today and false on an image tomorrow.
  expect(sheet.text, name).not.toMatch(/so far|still running|today|\bnow\b/i);
  expect(sheet.faults, name).toEqual([]);
  return sheet;
}

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Opens the console on an answer that carries one chart, table or card. */
async function answerWith(page: Page, event: "chart" | "table" | "card", data: unknown) {
  await page.route("**/agent/ask", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: [
        sse("delta", { text: "WORDS OF THE ANSWER" }),
        sse(event, data),
        sse("sources", { sources: [] }),
        sse("done", { stopReason: "complete" }),
      ].join(""),
    }),
  );
  await page.goto("/ai-agent");
  await page.getByRole("textbox").fill("show me");
  await page.getByRole("textbox").press("Enter");
  await expect(page.getByRole("figure").first()).toBeVisible();
}

test.describe("an image of a chart page", () => {
  for (const { slug, title } of CHARTS) {
    test(slug, async ({ page }) => {
      await watchSheets(page);
      await page.goto(`/charts/${slug}`);
      await expect(page.getByRole("button", { name: "csv" })).toBeVisible();
      if ((await page.getByRole("button", { name: "png" }).count()) === 0) {
        // No image only where the page has nothing to draw either.
        await expect(
          page
            .locator("main")
            .getByText(/unavailable/i)
            .first(),
        ).toBeVisible();
        return;
      }
      const sheet = await saveImage(page, slug);
      expect(sheet.text).toContain(title);
      expect(sheet.text).toMatch(/Read \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\./);
    });
  }

  test("keeps the default green under another theme", async ({ page }) => {
    await watchSheets(page);
    await page.goto("/charts/median-fee");
    const green = await saveImage(page, "theme-green");
    await page.evaluate(() => (document.documentElement.dataset.theme = "amber"));
    const amber = await saveImage(page, "theme-amber");
    expect(amber.background).toBe(green.background);
  });

  test("names the days of the range shown, and asks for nothing outside the site", async ({
    page,
    baseURL,
  }) => {
    await watchSheets(page);
    await page.goto("/charts/median-fee");
    const all = await saveImage(page, "range-all");
    const outside: string[] = [];
    page.on("request", (r) => {
      const local = r.url().startsWith(baseURL!) || /^(data|blob):/.test(r.url());
      if (!local || r.method() !== "GET") outside.push(r.url().slice(0, 80));
    });
    await page.getByRole("button", { name: "30D" }).click();
    const month = await saveImage(page, "range-30d");
    expect(all.text).toContain("monthly");
    expect(month.text).toContain("daily");
    expect(outside).toEqual([]);
  });

  test("copies as an image", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/charts/median-fee");
    await page.getByRole("button", { name: "copy image" }).click();
    await expect(page.getByRole("button", { name: "copied" })).toBeVisible();
    const types = await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types);
    expect(types).toEqual(["image/png"]);
  });

  test("says so where the browser scrambles what a page draws", async ({ page }) => {
    await page.addInitScript(() => {
      CanvasRenderingContext2D.prototype.getImageData = (_x, _y, w, h) => {
        const noise = new ImageData(w, h);
        noise.data.forEach((_, i) => (noise.data[i] = (i * 97) % 256));
        return noise;
      };
    });
    await page.goto("/charts/median-fee");
    await page.getByRole("button", { name: "png" }).click();
    await expect(page.getByRole("button", { name: "blocked by your browser" })).toBeVisible();
  });
});

test.describe("an image of Zeno's answer", () => {
  test.skip(!AGENT_ON, "NEXT_PUBLIC_AGENT_ENABLED is not set for this build");

  const shown = [
    ...Object.entries(cards).map(([name, data]) => ({ event: "card" as const, name, data })),
    ...Object.entries(tables).map(([name, data]) => ({ event: "table" as const, name, data })),
  ];
  for (const { event, name, data } of shown) {
    test(name, async ({ page }) => {
      await watchSheets(page);
      await answerWith(page, event, data);
      if (name === "PENDING_CARD") {
        await expect(page.getByRole("button", { name: "png" })).toHaveCount(0);
        return;
      }
      const sheet = await saveImage(page, name);
      expect(sheet.text).not.toContain("WORDS OF THE ANSWER");
    });
  }

  for (const c of CHART_CASES) {
    test(`chart ${c.name}`, async ({ page }) => {
      await watchSheets(page);
      await answerWith(page, "chart", await chartFor(c));
      await saveImage(page, `chart-${c.name}`);
    });
  }
});
