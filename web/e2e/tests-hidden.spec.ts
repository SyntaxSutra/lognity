import { addBusiness, expect, openDemo, row, send, test, unique } from "./helpers";

test("the demo comes first, until there is real work", async ({ page }) => {
  await addBusiness(page, unique("Fold"));
  await page.goto("/app");
  await expect(page.getByRole("button", { name: "Send a test refund" })).toBeVisible();
  await page.getByRole("button", { name: "Double click" }).click();
  await expect(page.getByRole("status").filter({ hasText: "What happened?" })).toBeVisible({
    timeout: 40_000,
  });
  await expect(page.getByText("These are tests and sample data")).toBeVisible();

  const order = unique("REAL");
  await send(page, order);
  await expect(page.getByRole("dialog").getByText("Refund paid")).toBeVisible();
  await page.goto("/app");
  await expect(page.getByText("Without 1 test.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send a test refund" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Done/ })).toContainText("1");
  await openDemo(page);
  await expect(page.getByRole("button", { name: "Send a test refund" })).toBeVisible();

  await page.getByRole("link", { name: /^Done/ }).click();
  await expect(page.getByLabel("Hide tests")).toBeChecked();
  await expect(page.getByText(/^1 job$/)).toBeVisible();
  await page.getByLabel("Hide tests").click();
  await expect(row(page, "LAB-")).toContainText("Test");
  await expect(row(page, order)).not.toContainText("Test");
});

test("says when the simulator makes trouble, and what went wrong with a job", async ({ page }) => {
  // Shown, not done: the real switch would slow down the tests that run beside this one.
  await page.route("**/api/status", async (r) => {
    const answer = await r.fetch();
    await r.fulfill({
      response: answer,
      json: {
        ...(await answer.json()),
        simulating: { available: true, latency_ms: 0, fail_percent: 0, delay_percent: 50, drop_percent: 0 },
      },
    });
  });
  await page.goto("/app");
  await expect(page.getByText("50% of its answers come too late.")).toBeVisible();
  await expect(page.getByRole("banner").getByText("Simulated trouble")).toBeVisible();
  await expect(page.getByRole("banner").getByText("All running")).toHaveCount(0);
  await page.unroute("**/api/status");

  await page.goto("/app/jobs?state=DEAD");
  const dead = row(page, "ORD-1041"); // from the sample data
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(dead.getByText("No money moved.").filter({ visible: true })).toHaveCount(1);
    await expect(dead.getByText("then press Retry").filter({ visible: true })).toHaveCount(1);
  }
});
