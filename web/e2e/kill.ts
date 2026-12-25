import { expect, openDemo, test } from "./helpers";

for (const [button, words] of [
  ["Send a test refund", "The customer has the money"],
  ["Double click", "Lognity knows it and makes nothing new"],
  ["Payment reply lost", "Lognity asks the simulator if it already paid"],
  ["Kill server", "The server is back and reads what it had written down"],
] as const)
  test(`the demo: ${button}`, async ({ page }) => {
    await page.goto("/app");
    await openDemo(page);
    await page.getByRole("button", { name: button }).click();
    if (button === "Kill server") {
      await page.getByRole("button", { name: "Go back" }).click(); // it asks first, and "no" means no
      await expect(page.getByText("The steps appear here.")).toBeVisible();
      await page.getByRole("button", { name: button }).click();
      await page.getByRole("button", { name: "Kill it" }).click();
    }
    await expect(page.getByText(words)).toBeVisible({ timeout: 40_000 });
    await expect(page.getByRole("status").filter({ hasText: "What happened?" })).toBeVisible({ timeout: 40_000 });
    await expect(page.getByText("The demo stopped")).toHaveCount(0);
    await page.getByRole("button", { name: "Open this refund" }).click();
    await expect(page.getByRole("dialog").getByText("Refund paid")).toHaveCount(1); // once, not twice
  });
