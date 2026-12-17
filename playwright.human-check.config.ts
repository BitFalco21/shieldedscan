import { defineConfig, devices } from "@playwright/test";

/**
 * The browser check on its own server, with a test secret, so every other suite runs without it.
 * The secret is read at run time, so this reuses the production build `test:e2e` made and builds
 * only when there is none.
 */
const PORT = 3100;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "human-check.spec.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `(test -f .next/BUILD_ID || npm run build) && npm start -- -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    env: { CRAWL_GUARD_DISABLED: "1", HUMAN_CHECK_SECRET: "playwright-only-".repeat(2) },
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
