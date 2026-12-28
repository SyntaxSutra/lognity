import { addBusiness, expect, search, test, unique } from "./helpers";

// Somebody types a script where a name belongs. It must appear as text everywhere,
// and never run. The network side of this is in tools/attack.mjs.
test("scripts in names and orders are shown, never run", async ({ page, browser, problems }) => {
  await page.addInitScript(() => Object.assign(window, { stolen: 0 }));
  const evil = (id: string) => `<img src=x onerror=stolen++>${id}`;
  await addBusiness(page, evil(unique("B")));
  const order = unique("X");
  const note = `"><svg onload=stolen++>`;
  await page.goto("/app/jobs");
  await page.getByRole("button", { name: "New job" }).click();
  await page.getByLabel("Order", { exact: true }).fill("<b>1</b>"); // an order number has no such characters
  await page.getByLabel("Note (optional)").fill(note);
  await page.getByRole("button", { name: "Send refund" }).click();
  await expect(page.locator("input:invalid")).toHaveValue("<b>1</b>"); // the browser says so, and the server too
  await page.getByLabel("Order", { exact: true }).fill(order);
  await page.getByRole("button", { name: "Send refund" }).click();
  await expect(page.getByRole("dialog", { name: order })).toContainText(note);
  for (const path of [
    "/app",
    "/app/jobs",
    "/app/connect",
    "/app/business",
    "/app/settings",
    "/app/settings/people",
    "/app/settings/audit",
    "/app/events",
    "/app/payments",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { stolen: number }).stolen), path).toBe(0);
    expect(await page.locator("[onerror], [onload]").count(), path).toBe(0);
  }
  await page.goto("/app/jobs");
  await search(page).fill("<script>stolen++</script>");
  await expect(page.locator("script:text('stolen')")).toHaveCount(0);

  // The customer's page shows the name of the business to somebody without a login.
  const link = await page.evaluate(async () => {
    const id = localStorage.getItem("business") ?? sessionStorage.getItem("business");
    const { businesses } = await (await fetch("/api/me")).json();
    const res = await fetch("/api/business/links", {
      method: "POST",
      headers: { "content-type": "application/json", "Lognity-Business": id ?? String(businesses.at(-1).id) },
      body: JSON.stringify({ order_id: "X-1", amount_cents: 100, currency: "INR" }),
    });
    return (await res.json()).url as string;
  });
  const customer = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await customer.goto(new URL(link).pathname);
  await expect(customer.getByText(/<img src=x onerror=stolen\+\+>/).first()).toBeVisible();
  expect(await customer.locator("[onerror]").count()).toBe(0);
  await customer.context().close();

  // Even a script that did get in would not run: the browser is told to refuse it.
  await page.goto("/login");
  const ran = await page.evaluate(() => {
    const s = document.createElement("script");
    s.textContent = "window.injected = true";
    document.body.append(s);
    return (window as { injected?: boolean }).injected ?? false;
  });
  expect(ran).toBe(false);
  expect(problems.splice(0)).toEqual([expect.stringMatching(/inline script violates/)]);
});
