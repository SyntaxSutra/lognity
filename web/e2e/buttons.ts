import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";

// Presses every button there is, also inside menus and dialogs, and follows every
// link. A button that changes nothing, or a page that throws, fails the test.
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
  "/app",
  "/app/jobs",
  "/app/jobs?state=DEAD",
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
const BUTTONS = "button:visible, summary:visible, [role=menuitem]:visible, [role=menuitemradio]:visible";
const TOP = "[role=dialog], [role=alertdialog], [role=menu]";

// What a person could notice: the page, the address, the focus, a request, a copy.
async function look(page: Page) {
  return page.evaluate(() => {
    const body = document.body.cloneNode(true) as HTMLElement;
    body.querySelectorAll("[data-3d], time, [data-sonner-toaster]").forEach((e) => e.remove());
    const fields = [...document.querySelectorAll("input, select, textarea")].map(
      (e) => (e as HTMLInputElement).value + (e as HTMLInputElement).type,
    );
    const focus = document.activeElement?.closest("button")
      ? ""
      : (document.activeElement?.outerHTML.slice(0, 200) ?? "");
    const toasts = document.querySelectorAll("[data-sonner-toast]").length;
    return JSON.stringify([
      location.href,
      body.innerHTML,
      fields,
      focus,
      toasts,
      scrollY,
      (window as { signs?: number }).signs ?? 0,
    ]);
  });
}

async function open(page: Page, path: string, first?: number) {
  // The button before may load a page of its own once the server has answered, such as
  // Log out. That cancels this one, so it is asked for again.
  await page.goto(path).catch((e: Error) => {
    if (!e.message.includes("ERR_ABORTED")) throw e;
    return page.goto(path);
  });
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.locator(".animate-pulse")).toHaveCount(0);
  await page.waitForTimeout(250);
  if (first === undefined) return;
  await page.locator(BUTTONS).nth(first).click();
  await page.locator(TOP).last().waitFor();
}
const name = (page: Page, i: number, inside = "") =>
  page
    .locator(`${inside} :is(${BUTTONS.replaceAll(":visible", "")}):visible`)
    .nth(i)
    .evaluate((e) => ({
      text: (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 60),
      off: e.matches(":disabled, [data-disabled], [aria-disabled=true]"),
      on: e.matches(
        "[aria-pressed=true], [aria-selected=true], [aria-checked=true], [aria-current], [data-state=active]",
      ),
    }));

// Some switches change the simulated payment company for the whole server. Afterwards it
// is as calm as it was at the start.
test.afterEach(async ({ page }, { title }) => {
  if (!/provider|playground/.test(title)) return;
  const back = await page.request.put("/api/provider", {
    data: { available: true, latency_ms: 0, fail_percent: 0, delay_percent: 0, drop_percent: 0 },
  });
  expect(back.status()).toBe(200);
});

for (const path of PAGES)
  test(`every button on ${path} does something`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      const seen = window as { signs?: number };
      // The browser points at an empty field that is required.
      addEventListener("invalid", () => (seen.signs = (seen.signs ?? 0) + 1), true);
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async () => void (seen.signs = (seen.signs ?? 0) + 1) },
      });
    });
    await page.route("**/api/stream", (r) =>
      r.fulfill({ contentType: "text/event-stream", body: ": quiet\n\n" }),
    );
    // These would stop the server or the login for the pages tested at the same time.
    // They are pressed for real in kill.ts, login.spec.ts and tests/smoke.mjs.
    await page.route(/\/api\/(auth\/logout|admin\/(pause|resume)|demo\/kill)$/, (r) =>
      r.fulfill({ json: {} }),
    );
    await page.route("**/api/auth/second/*", (r) => r.fulfill({ status: 409, json: { error: "not now" } })); // pressed in second.spec.ts
    await page.route("**/api/auth/with/*/start", (r) =>
      r.fulfill({ status: 409, json: { error: "not now" } }),
    ); // pressed in signin.spec.ts
    await page.route("**/api/lab", (r) =>
      r.request().method() === "POST" ? r.fulfill({ status: 409, json: { error: "not now" } }) : r.continue(),
    );
    let asked = 0;
    page.on("request", (r) => ["fetch", "xhr"].includes(r.resourceType()) && r.method() !== "GET" && asked++);
    page.on("popup", () => asked++);
    page.on("download", () => asked++);

    const dead: string[] = [];
    let pressed = 0;
    let off = 0;
    const kinds = new Map<string, number>(); // rows of a list have the same buttons: three of each are enough
    const press = async (i: number, inside: string, label: string, on: boolean) => {
      const before = await look(page);
      const askedBefore = asked;
      await page
        .locator(inside ? `${inside} :is(${BUTTONS.replaceAll(":visible", "")}):visible` : BUTTONS)
        .nth(i)
        .click({ timeout: 5000 });
      pressed++;
      if (on) return; // it is already chosen
      await expect
        .poll(async () => asked > askedBefore || (await look(page).catch(() => "a new page")) !== before, {
          timeout: 2500,
          intervals: [50, 100, 200, 400],
        })
        .toBe(true)
        .catch(() => dead.push(label));
    };
    await open(page, path);
    const count = await page.locator(BUTTONS).count();
    for (let i = 0; i < count; i++) {
      if (i) await open(page, path);
      if (i >= (await page.locator(BUTTONS).count())) break; // an earlier press removed something
      const b = await name(page, i);
      expect.soft(b.text, `button ${i} on ${path} has a name`).not.toBe("");
      if (b.off) {
        off++;
        continue;
      }
      const kind = b.text.replace(/[\d:.,]+/g, "#");
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      if (kinds.get(kind)! > 3) continue;
      await press(i, "", b.text, b.on);
      if (!(await page.locator(TOP).count()) || !new URL(page.url()).pathname.startsWith("/app")) continue;
      // The shell's menus are the same on every page, so once is enough.
      if (path !== "/app" && (await page.getByRole("banner").locator("[data-state=open]").count())) continue;
      const inner = await page.locator(`${TOP}`).last().locator(BUTTONS).count();
      for (let k = 0; k < Math.min(inner, 14); k++) {
        await open(page, path, i);
        const top = `:is(${TOP})`;
        if (
          k >=
          (await page
            .locator(`${top} :is(button, summary, [role=menuitem], [role=menuitemradio]):visible`)
            .count())
        )
          break;
        const c = await name(page, k, top);
        if (c.off) {
          off++;
          continue;
        }
        await press(k, top, `${b.text} > ${c.text}`, c.on);
      }
    }
    console.log(`${path}: ${pressed} pressed, ${off} switched off`);
    expect(dead, "buttons that do nothing").toEqual([]);
  });

test("no link leads nowhere", async ({ page, request }) => {
  const links = new Map<string, string>();
  for (const path of PAGES) {
    await open(page, path);
    for (const href of await page
      .locator("a[href]")
      .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href)))
      links.set(href, path);
  }
  const origin = new URL(page.url()).origin;
  const own = [...links.keys()].filter((l) => l.startsWith(origin));
  const pages = new Set<string>();
  for (const link of own) {
    const { pathname, search } = new URL(link);
    if (/^\/(v1|api|sdk|examples)\/|\.\w+$/.test(pathname))
      expect.soft((await request.get(link)).status(), link).toBe(200);
    else pages.add(pathname + (pathname === "/app/jobs" ? "" : search));
  }
  for (const link of pages) {
    await open(page, link);
    expect
      .soft(new URL(page.url()).pathname, `${link}, found on ${links.get(origin + link)}`)
      .toBe(new URL(link, origin).pathname);
  }
  console.log(
    `${own.length} links checked. Other sites: ${[...links.keys()].filter((l) => !l.startsWith(origin)).join(" ") || "none"}`,
  );
});
