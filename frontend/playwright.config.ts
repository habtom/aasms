import { defineConfig } from "@playwright/test";

const isCI = !!process.env.CI;

const testDbUrl = "postgresql://sms_user:sms_password@localhost:5432/sms_db_test";

// An app that runs already, in test mode (E2E_TEST_MODE=true for the python service), for
// example the containers: E2E_BASE_URL=http://localhost:3000 npm run test:e2e
// Without it, the tests build the app and start both services against a test database.
const runningApp = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [["github"], ["list"]] : "list",
  timeout: 60_000,

  use: {
    baseURL: runningApp || "http://localhost:3001",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // A browser that is installed already, where Playwright's own cannot be downloaded
    launchOptions: process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {},
  },

  ...(runningApp
    ? {}
    : {
        globalSetup: "./e2e/global-setup.ts",
        webServer: [
          {
            command: "uv run uvicorn src.main:app --port 8001",
            cwd: "../python-service",
            port: 8001,
            reuseExistingServer: !isCI,
            timeout: 30_000,
            env: {
              E2E_TEST_MODE: "true",
              DATABASE_URL: testDbUrl,
            },
          },
          {
            // Use next start (production mode) to avoid dev server lock conflicts
            command: `npx next start --port 3001`,
            port: 3001,
            reuseExistingServer: !isCI,
            timeout: 60_000,
            env: {
              DATABASE_URL: testDbUrl,
              PYTHON_SERVICE_URL: "http://localhost:8001",
              FILE_STORE_DIR: "./.data/e2e-files",
            },
          },
        ],
      }),
});
