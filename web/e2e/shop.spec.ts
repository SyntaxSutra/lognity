import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";

// The answers of the public demo are written down here, as in crash.spec.ts.
const T = Date.now();
const steps = ["sent", "saved", "crash", "recovered", "again", "checked", "result"].map((code, i) => ({
  code,
  at: T + i * 90,
}));
const run = (passed: boolean, careless = ["pay-9", "pay-8"]) => ({
  run: { id: "abc", startedAt: T, finished: true, passed, steps, ledger: ["pay-7"], careless },
});
const demo = (page: Page, live: boolean, answer: object) =>
  page.route(/\/api\/try(\/.*)?$/, (r) =>
    r.request().method() === "POST" ? r.fulfill(answer) : r.fulfill({ json: { live } }),
  );
const tap = (page: Page) => page.getByRole("button", { name: "Get my money back" }).click();
const book = (page: Page, name: string) => page.getByRole("region", { name });

test("one tap in the shop shows the bank's own numbers for both shops", async ({ page }) => {
  await demo(page, true, { status: 202, json: run(true) });
  await page.goto("/shop");
  await expect(page.locator("[data-shop=live]")).toBeVisible();
  await tap(page);
  const without = book(page, "The shop without Lognity");
  const withIt = book(page, "The shop with Lognity");
  await expect(without.getByText("₹499.00 lost")).toBeVisible({ timeout: 20_000 });
  await expect(without.getByText("pay-8")).toBeVisible();
  await expect(without.getByText("pay-9")).toBeVisible();
  await expect(without.getByText("₹9,002.00")).toBeVisible();
  await expect(withIt.getByText("Nothing lost")).toBeVisible();
  await expect(withIt.getByText("pay-7")).toBeVisible();
  await expect(withIt.getByText("₹9,501.00")).toBeVisible();
  await expect(page.getByText("540 ms")).toBeVisible();
});

test("a test that failed shows no winner and takes no money", async ({ page }) => {
  await demo(page, true, { status: 202, json: run(false) });
  await page.goto("/shop");
  await expect(page.locator("[data-shop=live]")).toBeVisible();
  await tap(page);
  await expect(page.getByText("so there is no result to show")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Nothing lost")).toHaveCount(0);
  await expect(page.getByText("₹499.00 lost")).toHaveCount(0);
  await expect(page.getByText("₹10,000.00")).toHaveCount(4);
});

test("without a server the shop says that it is a drawing", async ({ page }) => {
  await demo(page, false, { json: {} });
  await page.goto("/shop");
  await expect(page.getByText("A drawing in your browser. No server is killed")).toBeVisible();
  await tap(page);
  await expect(page.getByText("₹499.00 lost")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("What the test server really did")).toHaveCount(0);
});

test("the month is a calculation with the visitor's own number", async ({ page }) => {
  await page.goto("/shop");
  await expect(page.getByText("₹9,980.00")).toBeVisible();
  await page.getByLabel("Refunds cut off in a month").fill("50");
  await expect(page.getByText("₹24,950.00")).toBeVisible();
});

test("on a phone, a tap brings both bank accounts into sight", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await demo(page, true, { status: 202, json: run(true) });
  await page.goto("/shop");
  await expect(page.locator("[data-shop=live]")).toBeVisible();
  await tap(page);
  for (const name of ["The shop without Lognity", "The shop with Lognity"])
    await expect(book(page, name)).toBeInViewport({ ratio: 0.95 });
});
