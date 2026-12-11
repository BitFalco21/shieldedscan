/**
 * A transaction a zero-indexer hub holds for its next batch is in no node's mempool, so the
 * explorer has no record of it. Its `/tx` page says it is queued (200, unindexed) and refreshes
 * itself; a txid nobody holds is still a real 404. The fixture hub holds `HUB_QUEUED_TXID` only,
 * and the browser never contacts a hub: only this origin is asked.
 */

import { expect, test } from "@playwright/test";
import { HUB_QUEUED_TXID, settleLayout, TIP_HEIGHT } from "./surface";

const HUB_ON = process.env.NEXT_PUBLIC_ZERO_INDEXER_HUB === "1";
test.skip(!HUB_ON, "NEXT_PUBLIC_ZERO_INDEXER_HUB is not set for this build");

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

test("it polls this site, and only this site, every 15 seconds", async ({ page, baseURL }) => {
  await page.clock.install();
  const origins = new Set<string>();
  page.on("request", (r) => origins.add(new URL(r.url()).origin));
  await page.goto(`/tx/${HUB_QUEUED_TXID}`);
  await expect(page.getByText("This page checks again every 15 seconds.")).toBeVisible();
  const polled = page.waitForResponse((r) =>
    r.url().endsWith(`/api/hub-queue?txid=${HUB_QUEUED_TXID}`),
  );
  await page.clock.runFor(15_000);
  expect(await (await polled).json()).toEqual({ txid: HUB_QUEUED_TXID, state: "queued" });
  // Still queued: the panel stays, nothing re-renders into a 404.
  await expect(page.getByText("Queued for batched publication")).toBeVisible();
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
