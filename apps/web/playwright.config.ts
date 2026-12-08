import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env["E2E_PORT"] ?? 3100);
/**
 * E2E_STACK=1 runs e2e/stack/** against the full docker compose stack (web + API + Postgres +
 * storage + Mailpit). Without it, only the web shell tests run against `next start`.
 */
const STACK = process.env["E2E_STACK"] === "1";
const baseURL =
  process.env["E2E_BASE_URL"] ?? (STACK ? "http://localhost:3000" : `http://localhost:${PORT}`);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 2 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "on-first-retry" },
  projects: STACK
    ? [{ name: "stack", testDir: "./e2e/stack", use: { ...devices["Desktop Chrome"] } }]
    : [
        { name: "desktop", testIgnore: /stack\//, use: { ...devices["Desktop Chrome"] } },
        // Definition of done: every flow works at mobile width.
        { name: "mobile", testIgnore: /stack\//, use: { ...devices["Pixel 7"] } },
      ],
  webServer:
    STACK || process.env["E2E_BASE_URL"]
      ? undefined
      : {
          command: `pnpm exec next start --port ${PORT}`,
          url: `http://localhost:${PORT}/api/health`,
          reuseExistingServer: !process.env["CI"],
          timeout: 120_000,
        },
});
