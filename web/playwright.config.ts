import { defineConfig, devices } from "@playwright/test";

// Runs against a Lognity that is already up, in demo mode, and not yours: the
// tests add accounts, businesses and refunds, and they kill the engine.
// It uses the Edge that is on the computer (or CHANNEL=chrome), so nothing is downloaded.
const desktop = { ...devices["Desktop Edge"], channel: process.env.CHANNEL ?? "msedge" };
const owner = { storageState: "e2e/.state/owner.json" };
export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.state/results",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 3,
  reporter: "list",
  use: {
    baseURL: process.env.LOGNITY_URL ?? "http://localhost:8080",
    locale: "en-GB",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "first account", testMatch: "first-account.ts", use: desktop },
    { name: "tests", testMatch: "*.spec.ts", dependencies: ["first account"], use: { ...desktop, ...owner } },
    // Alone and last: it stops the engine that the others need.
    { name: "kill the engine", testMatch: "kill.ts", dependencies: ["tests"], use: { ...desktop, ...owner } },
    // Last, because it also presses the buttons that delete things.
    {
      name: "every button",
      testMatch: "buttons.ts",
      dependencies: ["kill the engine"],
      use: { ...desktop, ...owner },
    },
  ],
});
