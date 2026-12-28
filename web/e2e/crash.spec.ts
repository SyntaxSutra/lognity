import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";

// The public demo has an engine of its own, which a normal Lognity does not have. Here its
// answers are written down. The real one is tested in api/test/tryit.test.ts and kill.ts.
const T = Date.now();
const steps = [
  ["sent", 0],
  ["saved", 10],
  ["crash", 100],
  ["recovered", 512],
  ["again", 520],
  ["checked", 530],
  ["result", 560],
].map(([code, at]) => ({ code, at: T + Number(at) }));
const run = (shown: number, more = {}) => ({
  run: {
    id: "abc",
    startedAt: T,
    finished: shown === steps.length,
    passed: shown === steps.length || null,
    steps: steps.slice(0, shown),
    ledger: shown === steps.length ? ["pay-7"] : [],
    careless: shown === steps.length ? ["pay-9", "pay-8"] : [],
    ...more,
  },
});
async function publicDemo(page: Page, post: () => object, get: () => object) {
  await page.route(/\/api\/try(\/.*)?$/, (r) => {
    if (r.request().method() === "POST") return r.fulfill(post());
    return r.fulfill(r.request().url().endsWith("/try") ? { json: { live: true } } : get());
  });
}

test("the front page kills a real server and shows what the bank wrote down", async ({ page }) => {
  let asked = 0;
  let shown = 1;
  // Somebody else is first, so this visitor waits for their turn.
  await publicDemo(
    page,
    () =>
      asked++
        ? { status: 202, json: run(shown) }
        : { status: 409, json: { error: "somebody else is killing it right now" } },
    () => ({ json: run((shown = Math.min(steps.length, shown + 1))) }),
  );
  await page.goto("/");
  const show = page.locator("[data-crash=live]");
  await show.getByRole("button", { name: "Kill the server" }).click();
  await expect(show.getByRole("button", { name: "You are next" })).toBeDisabled();
  await expect(show.getByText("This really happened.")).toBeVisible({ timeout: 30_000 });
  await expect(show.getByText("1 request, 2 refunds", { exact: true })).toBeVisible();
  await expect(show.getByText("1 request, 1 refund", { exact: true })).toBeVisible();
  await expect(show.getByText("pay-8 and pay-9")).toBeVisible();
  await expect(show.getByRole("status")).toHaveText(
    "Without Lognity: 1 request, 2 refunds. With Lognity: 1 request, 1 refund.",
  );
});

test("it shows what was measured, also when that is bad news", async ({ page }) => {
  await publicDemo(
    page,
    () => ({ status: 202, json: run(steps.length, { passed: false }) }),
    () => ({ json: run(steps.length) }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Kill the server" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The test did not finish" })).toBeAttached({
    timeout: 20_000,
  });
  await expect(page.locator("[data-crash]").getByText("1 request,")).toHaveCount(0);
});

test("without a server it is a drawing, and says so", async ({ page }) => {
  await publicDemo(
    page,
    () => ({ status: 429, json: { error: "enough crashes for today" } }),
    () => ({ json: {} }),
  );
  await page.goto("/");
  await page.locator("[data-crash=live]").getByRole("button", { name: "Kill the server" }).click();
  const drawing = page.locator("[data-crash=drawing]");
  await expect(
    drawing.getByText("This time it is a drawing in your browser: enough crashes for today."),
  ).toBeVisible();
  await expect(drawing.getByText("1 request, 2 refunds", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("This really happened")).toHaveCount(0);
});

test("the switch shows the measured numbers with and without the protection", async ({ page }) => {
  await page.goto("/");
  const protection = page.getByRole("switch", { name: "Protection" });
  await expect(page.getByText("of 543 jobs were done twice")).toBeVisible();
  await protection.focus();
  await page.keyboard.press("Space");
  await expect(protection).toBeChecked();
  await expect(page.getByText("of 548 jobs were done twice")).toBeVisible();
});
