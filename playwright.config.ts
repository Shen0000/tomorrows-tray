import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  use: {
    baseURL: "http://127.0.0.1:3173",
    trace: "on-first-retry",
  },
  webServer: {
    command: "node e2e/start-server.mjs",
    url: "http://127.0.0.1:3173/dashboard",
    timeout: 120_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
  projects: [{
    name: "chromium",
    use: { ...devices["Desktop Chrome"], channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL },
  }],
});
