import { readFileSync } from "node:fs";
import { addBusiness, expect, test, unique } from "./helpers";

test("connects an app in three steps", async ({ page }) => {
  await addBusiness(page, unique("Connect"));
  await page.goto("/app/connect");
  await expect(page.getByText("Replace YOUR_KEY with your key")).toBeVisible();
  await page.getByRole("button", { name: "Make my key" }).click();
  const key = (await page.locator("code", { hasText: /^lgn_/ }).first().textContent())!;
  for (const name of ["PowerShell", "curl", "C++", "Node", "Python"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.locator("pre").first()).toContainText(key); // ready to copy
    await expect(page.locator("pre").first()).toContainText("refund");
  }
  await page.getByRole("button", { name: "No address yet? Use the test inbox" }).click();
  await expect(page.getByText("It works. The last message arrived")).toBeVisible();

  await page.getByRole("button", { name: "Run it for me" }).click();
  await page.getByRole("button", { name: /^See refund TEST-/ }).click();
  await expect(page.getByRole("dialog").getByText("Refund paid")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Job done")).toBeVisible();
  await page.getByText("Job done").click();
  await expect(page.locator("pre", { hasText: '"type": "job.done"' })).toContainText('"status": "done"');
});

test("hands out the three helper files, and shows the quick start without a login", async ({ browser }) => {
  const context = await browser.newContext({ storageState: undefined });
  const page = await context.newPage();
  await page.goto("/developers");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quick start");
  for (const file of ["lognity.hpp", "lognity.mjs", "lognity.py"]) {
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: new RegExp(`^${file.replace(".", "\\.")}`) }).click();
    expect(readFileSync(await (await download).path(), "utf8")).toBe(
      readFileSync(`public/sdk/${file}`, "utf8"),
    );
  }
  await expect(page.getByText("PROVIDER_HOST")).toBeHidden(); // technical parts only when asked
  await page.getByText("Connect a real payment, order or message service").click();
  await expect(page.getByText("PROVIDER_HOST")).toBeVisible();
  await context.close();
});
