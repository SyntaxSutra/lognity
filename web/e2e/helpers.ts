import { test as base, expect, type Page } from "@playwright/test";

export { expect };
export const PASSWORD = process.env.LOGNITY_PASSWORD ?? "only-for-browser-tests";
export const OWNER = process.env.LOGNITY_EMAIL ?? "owner@example.com";
export const unique = (name: string) => `${name}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

// Every test also fails when its page throws, or breaks its own security rules.
export const watch = (page: Page, problems: string[]) => {
  page.on("pageerror", (e) => problems.push(e.message));
  page.on(
    "console",
    (m) => m.type() === "error" && !/status of 4\d\d/.test(m.text()) && problems.push(m.text()),
  );
};
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      watch(page, problems);
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export async function send(page: Page, order: string, simulate?: string) {
  await page.goto("/app/jobs");
  await page.getByRole("button", { name: "New job" }).click();
  await page.getByLabel("Order", { exact: true }).fill(order);
  if (simulate) await page.getByLabel("What should go wrong?").selectOption({ label: simulate });
  await page.getByRole("button", { name: "Send refund" }).click();
  await expect(page.getByRole("heading", { name: "What happened" })).toBeVisible();
}
// A drawer that is still closing holds the keyboard, and what is typed then goes nowhere.
export async function closeDrawer(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
export const search = (page: Page) => page.getByPlaceholder("Order or payment ID");
export const row = (page: Page, order: string) => page.getByRole("row").filter({ hasText: order });

export async function invite(page: Page, role: "viewer" | "operator" | "admin"): Promise<string> {
  await page.goto("/app/settings/people");
  await page.getByRole("button", { name: "Invite" }).click();
  await page.getByRole("dialog").getByRole("combobox").selectOption(role);
  await page.getByRole("button", { name: "Make the link" }).click();
  return (await page
    .getByRole("dialog")
    .getByText(/^https?:/)
    .textContent())!;
}
export async function addBusiness(page: Page, name: string) {
  await page.goto("/app");
  await page.getByRole("button", { name: /^Business:/ }).click();
  await page.getByRole("menuitem", { name: "Add a business" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add business" }).click();
  await expect(page.getByRole("button", { name: `Business: ${name}` })).toBeVisible();
}
// Closed as soon as the business has a real job.
export async function openDemo(page: Page) {
  const button = page.getByRole("button", { name: "Open the demo" });
  await expect(button.or(page.getByRole("button", { name: "Send a test refund" }))).toBeVisible();
  if (await button.isVisible()) await button.click();
}
