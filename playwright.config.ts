import { defineConfig } from "@playwright/test";
const baseURL = process.env.DEMO_URL || "http://127.0.0.1:4217/";
export default defineConfig({
  testDir: "e2e",
  use: {
    baseURL,
    channel: process.env.CI ? undefined : "chrome",
    viewport: { width: 1440, height: 980 },
  },
  timeout: 90000,
  expect: { timeout: 40000 },
  webServer: process.env.DEMO_URL
    ? undefined
    : { command: "node preview.mjs", url: baseURL },
});
