import { defineConfig } from "@playwright/test";
import { DB_DIR, PORT } from "./e2e/shared.ts";

const executablePath = process.env.CHROMIUM_PATH;

export default defineConfig({
  testDir: "e2e",
  // The tests share one database, and a leave balance.
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    // Always started fresh, because the seed replaces the database under it.
    command: `node e2e/seed.ts && wrangler dev --port ${PORT} --persist-to ${DB_DIR}`,
    url: `http://localhost:${PORT}`,
    timeout: 60_000,
  },
});
