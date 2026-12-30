import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, send, test, unique } from "./helpers";

test.describe.configure({ mode: "parallel" });
const PAGES = [
  "/",
  "/developers",
  "/shop",
  "/privacy",
  "/terms",
  "/forgot",
  "/login",
  "/signup",
  "/join",
  "/app",
  "/app/jobs",
  "/app/connect",
  "/app/business",
  "/app/settings",
  "/app/settings/people",
  "/app/settings/server",
  "/app/settings/audit",
  "/app/advanced",
  "/app/provider",
  "/app/events",
  "/app/payments",
  "/app/system",
  "/app/lab",
  "/app/playground",
];

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
async function faults(page: Page, where: string, skip: string[] = []) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).disableRules(skip).analyze();
  return violations.map(
    (v) =>
      `${where} ${v.id}: ${v.nodes
        .slice(0, 3)
        .map((n) => n.html.slice(0, 160))
        .join(" | ")}`,
  );
}

for (const theme of ["light", "dark"] as const) {
  test(`every page is readable and usable, ${theme}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(page.locator(".animate-pulse")).toHaveCount(0);
      expect.soft(await faults(page, path)).toEqual([]);
    }
  });

  test(`what opens on top is readable too, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript((t) => localStorage.setItem("theme", t), theme);
    const order = unique("LOOK");
    await send(page, order);
    await expect(page.getByRole("dialog", { name: order }).getByText("Refund paid")).toBeVisible();
    expect.soft(await faults(page, "job")).toEqual([]);
    await page.keyboard.press("Escape");
    for (const name of [/^New job/, /^Business:/, /^Notifications/, "Your account and more", "health"]) {
      await (
        name === "health"
          ? page.getByRole("banner").getByText("All running")
          : page.getByRole("button", { name })
      ).click();
      await expect(page.locator("[role=dialog], [role=menu]").last()).toBeVisible();
      // The page behind an open menu is hidden, and the menu keeps the focus: see the keyboard test.
      expect.soft(await faults(page, String(name), ["aria-hidden-focus"])).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.locator("[role=dialog], [role=menu]")).toHaveCount(0);
    }
  });
}

test("nothing sticks out on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect.soft(wide, path).toBeLessThanOrEqual(0);
  }
});

test("works with the keyboard alone", async ({ page }) => {
  await page.goto("/app/jobs?q=no-such-order");
  await page.getByRole("button", { name: "New job" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "New job" })).toBeVisible();
  for (let i = 0; i < 12; i++) await page.keyboard.press("Tab"); // the focus cannot leave the dialog
  expect(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New job" })).toBeFocused();
  const business = page.getByRole("button", { name: /^Business:/ });
  await business.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(business).toBeFocused();
});

test("follows the computer's dark mode, until somebody chooses", async ({ page, problems }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/assets/*.js", (r) => r.abort()); // only what is there before the app loads
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark"); // so nothing flashes white
  await page.unroute("**/assets/*.js");
  problems.length = 0; // the aborted files
  await page.goto("/app");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Your account and more" }).focus();
  await page.keyboard.press("Enter"); // opens the menu on its first entry
  await expect(page.getByRole("menuitem", { name: "Use dark colours" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("walks from page to page without a reload", async ({ page }) => {
  await page.goto("/app");
  for (const name of ["Jobs", "Connect", "Home", "Jobs", "Home"]) {
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: new RegExp(`^${name}`) })
      .click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name === "Home" ? /./ : name);
  }
});

test("the Tab key reaches everything on every page, and shows where it is", async ({ page }) => {
  test.setTimeout(180_000);
  // No live updates: other tests add jobs, and the lists would move under the Tab key.
  await page.route("**/api/stream", (r) =>
    r.fulfill({ contentType: "text/event-stream", body: ": quiet\n\n" }),
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    const wanted = await page.evaluate(() => {
      const all = [
        ...document.querySelectorAll<HTMLElement>(
          "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex='0']",
        ),
      ];
      return all.filter(
        (e) =>
          e.tabIndex >= 0 &&
          e.checkVisibility({ visibilityProperty: true }) &&
          !(e instanceof HTMLInputElement && e.type === "radio" && !e.checked),
      ).length;
    });
    const seen = new Set<string>();
    const unclear: string[] = [];
    for (let i = 0; i < wanted + 15; i++) {
      await page.keyboard.press("Tab");
      const at = await page.evaluate(() => {
        const e = document.activeElement as HTMLElement;
        if (!e || e === document.body) return null;
        e.dataset.walk ??= String(document.querySelectorAll("[data-walk]").length);
        const look = getComputedStyle(e);
        const box = e.getBoundingClientRect();
        const [x, y] = [box.left + Math.min(box.width / 2, 40), box.top + Math.min(box.height / 2, 12)];
        const top = document.elementFromPoint(x, y);
        return {
          id: e.dataset.walk,
          html: e.outerHTML.slice(0, 120),
          ring: look.outlineStyle !== "none" && parseFloat(look.outlineWidth) >= 2,
          shown: !!top && (e.contains(top) || top.contains(e)),
        };
      });
      if (!at || (seen.has(at.id) && i >= wanted)) break;
      seen.add(at.id);
      if (!at.ring) unclear.push(`no ring: ${at.html}`);
      if (!at.shown) unclear.push(`hidden: ${at.html}`);
    }
    expect.soft(unclear, path).toEqual([]);
    expect.soft(seen.size, `${path} has ${wanted} things to reach`).toBeGreaterThanOrEqual(wanted);
  }
});

test("the bar at the top never covers what the keyboard reaches", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto("/app");
  const day = page.getByRole("region", { name: "Jobs per day" }).getByRole("link").last();
  await expect(day).toBeVisible();
  const before = page.getByRole("region", { name: "Jobs per day" }).getByRole("link").nth(5);
  for (const under of [10, 40, 70]) {
    await before.focus();
    await day.evaluate((e, y) => scrollBy(0, e.getBoundingClientRect().top - y), under);
    await page.keyboard.press("Tab");
    await expect(day).toBeFocused();
    expect(
      await day.evaluate((e) => {
        const b = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + 6));
      }),
      `${under} px from the top`,
    ).toBe(true);
  }
});

test("the week on Home opens the jobs of a day, by keyboard", async ({ page }) => {
  await send(page, unique("WEEK"));
  await page.goto("/app");
  const today = page.getByRole("region", { name: "Jobs per day" }).getByRole("link").last();
  const count = (await today.textContent())!.match(/^([\d,]+) jobs?, /)![1]!;
  expect(Number(count.replace(",", ""))).toBeGreaterThan(0);
  await today.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/from=\d{4}-\d\d-\d\d&to=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Jobs");
  await expect(page.getByText(/^\d+ jobs?$/)).toBeVisible();
});
