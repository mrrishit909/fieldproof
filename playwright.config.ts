import { defineConfig, devices } from "@playwright/test";

// Runs against the production build served by the real Worker with local D1. Fixture mode only: no API key is ever set here.
// Port 8788 and inspector port 9238 are this product's own; other products run on their own ports at the same time.
const PORT = 8788;
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  timeout: 120_000,
  use: { baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", testIgnore: /camera\.spec/, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "webkit", testIgnore: /camera\.spec/, use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } } },
    // A synthetic camera instead of a real one, so the capture success path can run without hardware.
    { name: "chromium-camera", testMatch: /camera\.spec/, use: { ...devices["Desktop Chrome"], permissions: ["camera"],
      launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } } },
  ],
  // E2E_BASE_URL points the same tests at a deployed site (no local server is started).
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: `rm -rf .wrangler/state && node scripts/ensure-dev-vars.mjs && npm run build && npm run migrate:local && wrangler dev --port ${PORT} --inspector-port 9238`,
    url: `http://localhost:${PORT}/`, reuseExistingServer: false, timeout: 120_000,
  },
});
