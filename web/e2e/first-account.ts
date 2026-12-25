import { expect, OWNER, PASSWORD, test } from "./helpers";

test("the first person makes an account and is shown around", async ({ page }) => {
  await page.goto("/login");
  const email = page.getByLabel("Email");
  await expect(email).toBeVisible();
  const business = page.getByLabel("Name of your business");
  const first = await business.isVisible();
  if (first) await business.fill("Kettle & Co");
  await email.fill(OWNER);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.locator("form button[type=submit]").click();
  await expect(page).toHaveURL(/\/app$/);
  if (first) await expect(page.getByRole("heading", { level: 1 })).toHaveText("Kettle & Co");

  const tour = page.getByRole("dialog", { name: "Send a refund, then break it" });
  await expect(tour).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Start" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Try a refund" })).toBeVisible();
  await expect(tour).toBeHidden();
  await page.context().storageState({ path: "e2e/.state/owner.json" });
});
