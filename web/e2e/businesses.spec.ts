import { addBusiness, expect, invite, PASSWORD, row, search, send, test, unique, watch } from "./helpers";

test("two businesses never see each other", async ({ page, browser, problems }) => {
  test.setTimeout(120_000);
  const [order, shop, email] = [
    unique("SECRET"),
    unique("Shop"),
    `${unique("staff")}@example.com`.toLowerCase(),
  ];
  await send(page, order);
  const link = page.url(); // points at a refund of the first business
  const first = (await page
    .getByRole("button", { name: /^Business:/, includeHidden: true })
    .getAttribute("aria-label"))!.replace(/^Business: (.*)\. Change it$/, "$1");

  await addBusiness(page, shop);
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shop);
  await expect(page.getByText("No jobs yet")).toBeVisible();
  await page.goto("/app/jobs");
  await search(page).fill(order);
  await expect(page.getByText("No jobs match")).toBeVisible();

  // Somebody new joins only the second business.
  const other = await browser.newContext({ storageState: undefined });
  const staff = await other.newPage();
  watch(staff, problems);
  await staff.addInitScript(() => localStorage.setItem("tour-done", "1"));
  await staff.goto(await invite(page, "admin"));
  await expect(staff.getByRole("heading", { name: `Join ${shop}` })).toBeVisible();
  await staff.getByLabel("Email").fill(email);
  await staff.getByLabel(/^Password/).fill(PASSWORD);
  await staff.getByRole("button", { name: "Create account" }).click();
  await expect(staff.getByRole("heading", { level: 1 })).toHaveText(shop);
  await expect(staff.getByRole("button", { name: /^Business:/ })).toHaveCount(0); // nothing to switch to
  await staff.goto(link);
  await expect(staff.getByRole("dialog")).toContainText(/not found|no such/i);
  await expect(staff.getByRole("dialog")).not.toContainText(order);
  await staff.goto("/app/settings/server"); // that is the owner's
  await expect(staff).toHaveURL(/\/app\/settings$/);
  await expect(staff.getByRole("navigation", { name: "Settings" }).getByRole("link")).toHaveText([
    "Account",
    "People",
    "Audit log",
  ]);
  await send(staff, `${order}-B`);
  await other.close();

  // Two tabs with two businesses. A refund goes to the one its tab shows.
  const tab = await page.context().newPage();
  watch(tab, problems);
  await tab.goto("/app");
  await tab.getByRole("button", { name: /^Business:/ }).click();
  await tab.getByRole("menuitemradio", { name: first }).click();
  await expect(tab.getByRole("heading", { level: 1 })).toHaveText(first);
  await page.goto("/app/jobs"); // a reload follows the last choice
  await expect(page.getByRole("button", { name: `Business: ${first}` })).toBeVisible();
  await search(page).fill(order);
  await expect(row(page, order)).toHaveCount(1); // not the "-B" one
});

test("a tab keeps its business when another tab switches", async ({ page }) => {
  const shop = unique("Tab");
  await addBusiness(page, shop);
  await page.goto("/app/jobs");
  await expect(page.getByRole("button", { name: "New job" })).toBeVisible();
  const tab = await page.context().newPage();
  await tab.goto("/app");
  await tab.getByRole("button", { name: /^Business:/ }).click();
  await tab.getByRole("menuitemradio").first().click();
  await expect(tab.getByRole("heading", { level: 1 })).not.toHaveText(shop);
  // No reload here: this page still says the new shop, so the refund must land there.
  await page.getByRole("button", { name: "New job" }).click();
  await page.getByLabel("Order", { exact: true }).fill(`${shop}-1`);
  await page.getByRole("button", { name: "Send refund" }).click();
  await expect(page.getByRole("heading", { name: "What happened" })).toBeVisible();
  await tab.goto("/app/jobs");
  await search(tab).fill(shop);
  await expect(tab.getByText("No jobs match")).toBeVisible();
});

test("somebody with an account can join a second business", async ({ page, browser, problems }) => {
  const email = `${unique("both")}@example.com`.toLowerCase();
  const [one, two] = [unique("One"), unique("Two")];
  const context = await browser.newContext({ storageState: undefined });
  const person = await context.newPage();
  watch(person, problems);
  await person.addInitScript(() => localStorage.setItem("tour-done", "1"));
  await addBusiness(page, one);
  await person.goto(await invite(page, "viewer"));
  await person.getByLabel("Email").fill(email);
  await person.getByLabel(/^Password/).fill(PASSWORD);
  await person.getByRole("button", { name: "Create account" }).click();
  await expect(person.getByRole("heading", { level: 1 })).toHaveText(one);
  await person.goto("/app/jobs");
  await expect(person.getByRole("button", { name: "New job" })).toBeDisabled(); // a viewer only looks

  await addBusiness(page, two);
  await person.goto(await invite(page, "operator"));
  await person.getByRole("button", { name: `Join as ${email}` }).click();
  await expect(person.getByRole("heading", { level: 1 })).toHaveText(two);
  await person.getByRole("button", { name: `Business: ${two}` }).click();
  await expect(person.getByRole("menuitemradio")).toHaveText([new RegExp(one), new RegExp(two)]);
  await expect(person.getByRole("menuitem", { name: "Add a business" })).toHaveCount(0);
  await context.close();
});
