import { expect, send, test, unique } from "./helpers";

test("the tabs on Home show one kind of job, and New job is one click away", async ({ page }) => {
  const [good, bad] = [unique("HOME-OK"), unique("HOME-BAD")];
  await send(page, good);
  await page.goto("/app");
  const latest = page.getByRole("region", { name: "Latest jobs" });
  await expect(latest.getByText(good)).toBeVisible();

  await page.getByRole("button", { name: "New job" }).click();
  await page.getByLabel("Order", { exact: true }).fill(bad);
  await page.getByLabel("What should go wrong?").selectOption("always_fail");
  await page.getByRole("button", { name: "Send refund" }).click();
  await expect(page.getByRole("heading", { name: "What happened" })).toBeVisible();
  await page.goto("/app");

  await latest.getByRole("button", { name: "Needs attention" }).click();
  await expect(latest.getByText(bad)).toBeVisible({ timeout: 30_000 });
  await expect(latest.getByText(good)).toHaveCount(0);
  await latest.getByRole("button", { name: "Done" }).click();
  await expect(latest.getByText(good)).toBeVisible();
  await expect(latest.getByText(bad)).toHaveCount(0);
  await expect(latest.getByRole("link", { name: "See all" })).toHaveAttribute("href", /state=DONE/);
});

test("the chart names the day under the mouse and under the keyboard", async ({ page }) => {
  await page.goto("/app");
  const week = page.getByRole("region", { name: "Jobs per day" });
  const today = week.getByRole("link").last();
  const line = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  await expect(week.getByText("in the last 7 days")).toBeVisible();
  await today.hover();
  await expect(week.getByText(new RegExp(`^${line}: (\\d+|no) jobs?$`))).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(week.getByText("in the last 7 days")).toBeVisible();
  await today.focus();
  await expect(week.getByText(new RegExp(`^${line}: `))).toBeVisible();
});
