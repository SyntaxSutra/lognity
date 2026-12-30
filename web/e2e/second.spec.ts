// The second step at the login, as a person with a phone would use it.
import { createHmac } from "node:crypto";
import { expect, invite, PASSWORD, test, unique } from "./helpers";

const nobody = { storageState: { cookies: [], origins: [] } };
// What the app on the phone does with the key.
function phone(key: string, ahead = 0): string {
  const bits = [...key.toLowerCase()]
    .map((c) => "abcdefghijklmnopqrstuvwxyz234567".indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const mac = createHmac("sha1", Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))))
    .update(count)
    .digest();
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

test("turns on the second step, logs in with a code, and again with a recovery code", async ({
  page,
  browser,
}) => {
  const link = await invite(page, "viewer");
  const email = `${unique("phone")}@example.com`.toLowerCase();
  const mine = await (await browser.newContext(nobody)).newPage();
  await mine.addInitScript(() => localStorage.setItem("tour-done", "1"));
  await mine.goto(link);
  await mine.getByLabel("Email").fill(email);
  await mine.getByLabel(/^Password/).fill(PASSWORD);
  await mine.getByRole("button", { name: "Create account" }).click();
  await expect(mine).toHaveURL(/\/app$/);

  await mine.goto("/app/settings");
  await mine.getByRole("button", { name: "Turn on" }).click();
  const box = mine.getByRole("dialog");
  await box.getByLabel("Your Lognity password").fill(PASSWORD);
  await box.getByRole("button", { name: "I have an app" }).click();
  await expect(box.getByRole("img", { name: "Picture to scan with your app" })).toBeVisible();
  const key = (await box.getByText(/^[A-Z2-7]{32}$/).textContent())!;
  await box.getByLabel("Code").fill("000000");
  await box.getByRole("button", { name: "Turn on" }).click();
  await expect(box.getByRole("alert")).toContainText("This code is wrong");
  await box.getByLabel("Code").fill(phone(key));
  await box.getByRole("button", { name: "Turn on" }).click();
  await expect(box.getByRole("listitem")).toHaveCount(8);
  const recovery = (await box.getByRole("listitem").first().textContent())!;
  await box.getByRole("button", { name: "I have saved them" }).click();
  await expect(mine.getByText("On. After your password")).toBeVisible();
  await mine.context().close();

  for (const code of [phone(key, 1), recovery]) {
    const again = await (await browser.newContext(nobody)).newPage();
    await again.goto("/login");
    await again.getByLabel("Email").fill(email);
    await again.getByLabel(/^Password/).fill(PASSWORD);
    await again.locator("form button[type=submit]").click();
    await expect(again.getByText("One more step")).toBeVisible();
    expect((await again.request.get("/api/me")).status()).toBe(401); // not in yet
    await again.getByLabel("Code").fill("000000");
    await again.getByRole("button", { name: "Log in" }).click();
    await expect(again.getByRole("alert")).toContainText("wrong or was used already");
    await again.getByLabel("Code").fill(code);
    await again.getByRole("button", { name: "Log in" }).click();
    await expect(again).toHaveURL(/\/app$/);
    await again.context().close();
  }
});

test("asks for an email address when the server can send links", async ({ browser }) => {
  const page = await (await browser.newContext(nobody)).newPage();
  await page.route("**/api/setup", (r) =>
    r.fulfill({ json: { needsFirstAccount: false, signup: false, signIn: [], email: true } }),
  );
  let asked: unknown;
  await page.route("**/api/auth/forgot", (r) => {
    asked = r.request().postDataJSON();
    return r.fulfill({ status: 202, json: { ok: true } });
  });
  await page.goto("/login");
  await page.getByRole("link", { name: "Lost your password?" }).click();
  // The login page has an email field too, and stays until the next page is ready.
  await expect(page.getByRole("heading", { name: "Lost your password?" })).toBeVisible();
  await page.getByLabel("Email").fill("someone@example.com");
  await page.getByRole("button", { name: "Send me a link" }).click();
  await expect(page.getByText("If someone@example.com has an account")).toBeVisible();
  expect(asked).toEqual({ email: "someone@example.com" });
  await page.context().close();
});

test("says who can help when the server sends no emails", async ({ browser }) => {
  const page = await (await browser.newContext(nobody)).newPage();
  await page.route("**/api/setup", (r) =>
    r.fulfill({ json: { needsFirstAccount: false, signup: false, signIn: [], email: false } }),
  );
  await page.goto("/forgot");
  await expect(page.getByText("This server sends no emails")).toBeVisible();
  await page.context().close();
});

test("the privacy page says whom to ask about your data", async ({ browser }) => {
  const page = await (await browser.newContext(nobody)).newPage();
  let contact = "hello@example.com";
  await page.route("**/api/setup", (r) =>
    r.fulfill({ json: { needsFirstAccount: false, signup: true, signIn: [], email: false, contact } }),
  );
  await page.goto("/privacy");
  await expect(page.getByRole("link", { name: contact })).toHaveAttribute("href", `mailto:${contact}`);
  contact = "";
  await page.reload();
  await expect(page.getByText("the person who invited you")).toBeVisible();
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  await page.context().close();
});
