import { defineConfig, devices } from "@playwright/test";

const SITE_PORT = 47311;
const FIXTURE_PORT = 47312;

/** Browser tests of the built playground. From the repository root, `npm run test:e2e` builds the site and runs these. */
export default defineConfig({
  testDir: "e2e",
  outputDir: process.env["PEDANT_E2E_OUT"] ?? "test-results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  reporter: process.env["CI"] ? [["github"], ["list"]] : [["list"]],
  timeout: 45_000,
  use: {
    baseURL: `http://127.0.0.1:${String(SITE_PORT)}/mcp-pedant/`,
    // The fixture servers use a certificate made up at start.
    ignoreHTTPSErrors: true,
    trace: "retain-on-failure",
  },
  metadata: { fixtures: `https://127.0.0.1:${String(FIXTURE_PORT)}` },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "node e2e/servers.mjs",
    url: `http://127.0.0.1:${String(SITE_PORT)}/mcp-pedant/`,
    reuseExistingServer: false,
    env: { PEDANT_SITE_PORT: String(SITE_PORT), PEDANT_FIXTURE_PORT: String(FIXTURE_PORT) },
  },
});
