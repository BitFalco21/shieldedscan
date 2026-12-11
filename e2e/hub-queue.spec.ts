/**
 * A transaction a zero-indexer hub holds for its next batch is in no node's mempool, so the
 * explorer has no record of it. Its `/tx` page says it is queued (200, unindexed) and refreshes
 * itself; a txid nobody holds is still a real 404. The fixture hub holds `HUB_QUEUED_TXID` only,
 * and the browser never contacts a hub: only this origin is asked.
 */

import { expect, test } from "@playwright/test";
import { HUB_QUEUED_TXID, settleLayout, TIP_HEIGHT } from "./surface";

const NEXT_BATCH = (Math.floor(TIP_HEIGHT / 60) + 1) * 60;

test("a queued transaction renders the queued panel, unindexed", async ({ page }) => {
  const res = await page.goto(`/tx/${HUB_QUEUED_TXID}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(HUB_QUEUED_TXID);
  await expect(page.getByText("Queued for batched publication")).toBeVisible();
  await expect(page.getByText(`block ~${NEXT_BATCH.toLocaleString("en-US")}`)).toBeVisible();
  await expect(
    page.getByText(`~${(NEXT_BATCH - TIP_HEIGHT).toLocaleString("en-US")}`),
  ).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("it re-asks this site, and only this site, every 15 seconds", async ({ page, baseURL }) => {
  await page.clock.install();
  const origins = new Set<string>();
  page.on("request", (r) => origins.add(new URL(r.url()).origin));
  await page.goto(`/tx/${HUB_QUEUED_TXID}`);
  await expect(page.getByText("This page checks again every 15 seconds.")).toBeVisible();
  const refreshed = page.waitForRequest(
    (r) => r.url().includes(`/tx/${HUB_QUEUED_TXID}`) && r.headers()["rsc"] === "1",
  );
  await page.clock.runFor(15_000);
  await refreshed;
  expect([...origins]).toEqual([new URL(baseURL ?? page.url()).origin]);
});

test("a txid no hub holds is still a 404", async ({ page }) => {
  const res = await page.goto(`/tx/${"ab".repeat(32)}`);
  expect(res?.status()).toBe(404);
});

test("a hub answer that could not be read is a 404, never the queued panel", async ({ page }) => {
  await page.setExtraHTTPHeaders({ "x-e2e-fault": "getHubQueue" });
  const res = await page.goto(`/tx/${HUB_QUEUED_TXID}`);
  expect(res?.status()).toBe(404);
});

test("the panel fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/tx/${HUB_QUEUED_TXID}`);
  await settleLayout(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});
