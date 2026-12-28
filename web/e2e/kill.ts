import { expect, openDemo, test } from "./helpers";

for (const [button, words] of [
  ["Send a test refund", "The customer has the money"],
  ["Double click", "Lognity knows it and makes nothing new"],
  ["Payment reply lost", "Lognity asks the simulator if it already paid"],
] as const)
  test(`the demo: ${button}`, async ({ page }) => {
    await page.goto("/app");
    await openDemo(page);
    await page.getByRole("button", { name: button }).click();
    await expect(page.getByText(words)).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("status").filter({ hasText: "What happened?" })).toBeVisible({
      timeout: 40_000,
    });
    await expect(page.getByText("The demo stopped")).toHaveCount(0);
    await page.getByRole("button", { name: "Open this refund" }).click();
    await expect(page.getByRole("dialog").getByText("Refund paid")).toHaveCount(1); // once, not twice
  });

test("the red button on Home kills the real engine: twice without Lognity, once with it", async ({
  page,
}) => {
  // Every start of the engine has its own number. The page is told about it all the time.
  let engine: string | undefined;
  page.on("response", async (r) => {
    if (r.url().endsWith("/api/status") && r.ok())
      engine = (await r.json().catch(() => null))?.engine.health?.boot_id ?? engine;
  });
  await page.goto("/app");
  const show = page.locator("[data-crash]");
  await expect.poll(() => engine).toBeTruthy();
  const before = engine;
  await show.getByRole("button", { name: "Kill the server" }).click();
  await expect(show.getByText("This really happened.")).toBeVisible({ timeout: 40_000 });
  await expect(show).toHaveAttribute("data-crash", "live");
  await expect(show.getByText("1 request, 2 refunds", { exact: true })).toBeVisible();
  await expect(show.getByText("1 request, 1 refund", { exact: true })).toBeVisible();
  await expect.poll(() => engine).not.toBe(before); // another process than before
  await expect(show.getByRole("button", { name: "Kill it again" })).toBeEnabled();
  // The payments of the unprotected program are not work of this business.
  await page.goto("/app/payments");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText("CARELESS")).toHaveCount(0);
});
