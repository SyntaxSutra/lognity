import { expect, openDemo, OWNER, PASSWORD, test } from "./helpers";

// Nobody is logged in here.
test.use({ storageState: { cookies: [], origins: [] } });
const picture = "main [data-3d]";

test("refuses a wrong password, logs in with the right one, and logs out for good", async ({ page, context }) => {
  await page.goto("/login");
  await expect(page.locator(picture)).toHaveAttribute("data-3d", /ready|flat/);
  const password = page.getByLabel(/^Password/);
  await page.getByLabel("Email").fill(OWNER);
  await password.fill("not the password");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/password/i);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Email")).toHaveValue(OWNER); // nothing to type again
  await password.fill(PASSWORD);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const stolen = await context.cookies();
  await page.getByRole("button", { name: "Your account and more" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await context.addCookies(stolen); // an old copy of the cookie is worth nothing now
  await page.goto("/app");
  await expect(page).toHaveURL(/\/login$/);
});

test("shows and hides what you typed as a password", async ({ page }) => {
  await page.goto("/login");
  const password = page.getByLabel(/^Password/);
  await password.fill("three quiet words");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show what you typed" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("three quiet words");
  await page.getByRole("button", { name: "Hide what you typed" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("still works where the browser has no 3D", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("tour-done", "1"); // the tour would lie over the demo's button
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  for (const path of ["/", "/login"]) {
    await page.goto(path);
    await expect(page.locator("[aria-hidden][data-3d=flat] svg")).toBeVisible();
  }
  await page.getByLabel("Email").fill(OWNER);
  await page.getByLabel(/^Password/).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await openDemo(page);
  await expect(page.locator("[data-3d=flat]").getByText("Simulator")).toBeVisible();
});

test("draws flat where 3D would make the computer crawl", async ({ page }) => {
  await page.addInitScript(() => {
    const real = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === 0x9246 ? "ANGLE (Google, SwiftShader driver)" : real.call(this, name);
    };
  });
  await page.goto("/login");
  await expect(page.locator("[data-3d=flat] svg")).toBeVisible();
});

test("gives up 3D when every picture takes too long", async ({ page }) => {
  test.skip(!!process.env.CI, "GitHub's machines have no graphics card, so there is no 3D to test");
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (draw) => window.setTimeout(() => real(draw), 150);
  });
  await page.goto("/login");
  await expect(page.locator(picture)).toHaveAttribute("data-3d", "ready");
  await expect(page.locator("[data-3d=flat] svg")).toBeVisible();
});

test("the 3D log moves, but not for people who asked for less motion", async ({ page }) => {
  test.skip(!!process.env.CI, "GitHub's machines have no graphics card, so there is no 3D to test");
  const moves = async () => {
    await page.goto("/login");
    await expect(page.locator(picture)).toHaveAttribute("data-3d", "ready");
    await page.waitForTimeout(1800); // it has grown
    const canvas = page.locator(`${picture} canvas`);
    const first = await canvas.screenshot();
    await page.waitForTimeout(700);
    return !first.equals(await canvas.screenshot());
  };
  expect(await moves()).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await moves()).toBe(false);
});
