import { expect, test } from "./helpers";

test("the front page walks through a refund, step by step or by itself", async ({ page }) => {
  await page.goto("/");
  const walk = page.locator("#how");
  const step = walk.locator("[aria-current=step]");
  await walk.getByRole("button", { name: /^The server dies/ }).click();
  await walk.getByRole("button", { name: "Pause" }).click();
  await expect(step).toContainText("Your shop asks");
  await expect(walk.getByRole("button", { name: "One step back" })).toBeDisabled();
  for (let i = 0; i < 5; i++) await walk.getByRole("button", { name: "One step on" }).click();
  await expect(step).toContainText("did you pay this one?");
  await expect(walk.getByText("log line 4: RECONCILING")).toBeVisible();
  await expect(walk.getByText("Paid twice")).toBeVisible(); // the code that just tries again
  await expect(walk.getByText("₹499", { exact: true })).toBeVisible();
  await walk.getByRole("button", { name: "One step on" }).click();
  await expect(walk.getByText("Paid once")).toBeVisible();

  await walk
    .getByRole("button", { name: /^The answer gets lost/ })
    .last()
    .click(); // the way on
  await expect(walk.getByRole("button", { name: "Again" })).toBeVisible({ timeout: 20_000 }); // played to its end
  await expect(step).toContainText("Nothing is sent again");
});

test("the walk-through starts when it is seen, and waits for people who asked for less motion", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#how ol").scrollIntoViewIfNeeded();
  await expect(page.locator("#how [aria-current=step]")).toContainText("writes it down");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await page.locator("#how ol").scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  await expect(page.locator("#how [aria-current=step]")).toContainText("Your shop asks");
  await page.locator("#how").getByRole("button", { name: "Play" }).click();
  await expect(page.locator("#how [aria-current=step]")).toContainText("writes it down");
});
