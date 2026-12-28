// Needs the stand-in for Google and GitHub: node tools/fake_sign_in.mjs 7199, and the API
// started with LOGNITY_TEST_SIGN_IN_URL=http://127.0.0.1:7199. Without it these are skipped.
import type { Page } from "@playwright/test";
import { expect, invite, PASSWORD, test, unique } from "./helpers";

const FAKE = process.env.FAKE_SIGN_IN ?? "http://127.0.0.1:7199";
test.describe.configure({ mode: "serial" }); // the stand-in plays one person at a time
const nobody = { storageState: { cookies: [], origins: [] } };
const be = (page: Page, person: object | null) => page.request.put(`${FAKE}/person`, { data: person });
const somebody = () => ({
  id: String(Math.floor(Math.random() * 1e12)),
  email: `${unique("p")}@example.com`.toLowerCase(),
  verified: true,
});
const calm = (page: Page) => page.addInitScript(() => localStorage.setItem("tour-done", "1"));

test.beforeEach(async ({ request }) => {
  const { signIn } = await (await request.get("/api/setup")).json();
  test.skip(signIn.length !== 2, "Google and GitHub are not set up on this server");
});

test("creates an account with a password, and gets an empty business", async ({ browser }) => {
  const page = await (await browser.newContext(nobody)).newPage();
  await calm(page);
  const shop = unique("Mine");
  await page.goto("/login");
  await page.getByRole("link", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await page.getByLabel("Name of your business").fill(shop);
  await page.getByLabel("Email").fill(somebody().email);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(shop);
  await expect(page.getByText("No jobs yet")).toBeVisible();
  await page.context().close();
});

for (const name of ["Google", "GitHub"])
  test(`creates an account with ${name}, and logs in with it again`, async ({ browser }) => {
    const me = somebody();
    for (const path of ["/signup", "/login"]) {
      const page = await (await browser.newContext(nobody)).newPage();
      await calm(page);
      await be(page, me);
      await page.goto(path);
      await page.getByRole("button", { name: `Continue with ${name}` }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("My business");
      await page.goto("/app/settings");
      await expect(page.getByText(me.email)).toBeVisible();
      await expect(page.getByRole("button", { name: `Disconnect ${name}` })).toBeVisible();
      await page.getByRole("button", { name: `Disconnect ${name}` }).click();
      await page.getByRole("button", { name: "Disconnect", exact: true }).click();
      await expect(page.getByText("This is your only way to log in")).toBeVisible();
      await page.context().close();
    }
  });

test("offers only the buttons when passwords are not enough to join", async ({ browser }) => {
  const page = await (await browser.newContext(nobody)).newPage();
  await calm(page);
  await page.route(/\/api\/setup$/, async (r) => {
    const setup = await (await r.fetch()).json();
    await r.fulfill({ json: { ...setup, signupPassword: false } });
  });
  await be(page, somebody());
  await page.goto("/login");
  await expect(page.getByLabel("Email")).toBeVisible(); // who has a password still logs in with it
  await page.getByRole("link", { name: "Create account" }).click();
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("My business");
  await page.context().close();
});

test("says what to do when it does not work out", async ({ browser }) => {
  const page = await (await browser.newContext(nobody)).newPage();
  await be(page, null);
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page.getByRole("alert")).toContainText("You cancelled at Google");
  await be(page, { ...somebody(), email: "owner@example.com" });
  await page.getByRole("button", { name: "Continue with GitHub" }).click();
  await expect(page.getByRole("alert")).toContainText("Log in with your password first");
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
  await page.context().close();
});

test("joins with an invitation, connects a second way in, and disconnects it", async ({ page, browser }) => {
  const link = await invite(page, "viewer");
  const other = await (await browser.newContext(nobody)).newPage();
  await calm(other);
  await other.goto(link);
  await other.getByLabel("Email").fill(somebody().email);
  await other.getByLabel(/^Password/).fill(PASSWORD);
  await other.getByRole("button", { name: "Create account" }).click();
  await expect(other).toHaveURL(/\/app$/);
  await be(other, somebody());
  await other.goto("/app/settings");
  await other.getByRole("button", { name: "Connect GitHub" }).click();
  const password = other.getByLabel("Your Lognity password");
  await password.fill("not my password");
  await other.getByRole("button", { name: "Go to GitHub" }).click();
  await expect(other.getByText("the password is wrong")).toBeVisible();
  await password.fill(PASSWORD);
  await other.getByRole("button", { name: "Go to GitHub" }).click();
  await expect(other.getByText("GitHub is connected.")).toBeVisible();
  await other.getByRole("button", { name: "Disconnect GitHub" }).click();
  await other.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(other.getByRole("button", { name: "Connect GitHub" })).toBeVisible();
  await other.context().close();
});
