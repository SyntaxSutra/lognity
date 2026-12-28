import { closeDrawer, expect, row, search, send, test, unique } from "./helpers";

const day = (plus: number) => new Date(Date.now() + plus * 864e5).toLocaleDateString("en-CA"); // 2026-12-25

test("sends a refund and tells its story", async ({ page }) => {
  const order = unique("STORY");
  await send(page, order, "Do it, but lose the reply");
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Refund paid")).toBeVisible();
  const steps = await drawer.locator("ol").first().locator("li").allInnerTexts();
  expect(steps.join("\n")).toMatch(
    /\d+ \w+ \d{4}[^]*Refund accepted[^]*Asked the payment company[^]*No clear answer[^]*Asked if the money was already sent[^]*Refund paid[^]*nothing was done twice/,
  );
  await expect(drawer.getByText("Idempotency key")).toBeHidden(); // technical words only when asked
  await drawer.getByText("Technical details").click();
  await expect(drawer.getByText("Idempotency key")).toBeVisible();
  await closeDrawer(page);
  await expect(row(page, order)).toContainText("Done");
});

test("sends every kind of job, and talks about each in its own words", async ({ page }) => {
  for (const [kind, title, words] of [
    ["Payment", "Payment made", "payment company"],
    ["Order", "Order placed", "order service"],
    ["Message", "Message sent", "message service"],
  ] as const) {
    const order = unique(kind.toUpperCase());
    await page.goto("/app/jobs");
    await page.getByRole("button", { name: "New job" }).click();
    const dialog = page.getByRole("dialog", { name: "New job" });
    await dialog.getByRole("combobox").first().selectOption({ label: kind });
    await dialog.getByLabel("Order", { exact: true }).fill(order);
    if (kind === "Message") await dialog.getByLabel("Text of the message").fill("Your parcel is on its way");
    await expect(dialog.getByLabel("Amount")).toHaveCount(kind === "Payment" ? 1 : 0);
    await dialog.getByRole("button", { name: `Send ${kind.toLowerCase()}` }).click();
    const drawer = page.getByRole("dialog", { name: order });
    await expect(drawer.getByText(title)).toBeVisible();
    await expect(drawer.getByText(`Asked the ${words}`).first()).toBeVisible();
    if (kind !== "Payment") await expect(drawer).not.toContainText(/refund|money|paid/i);
    await closeDrawer(page);
    await page.getByLabel("Kind").selectOption({ label: `${kind}s` });
    await expect(row(page, order)).toContainText("Done");
    await page.getByLabel("Kind").selectOption({ label: kind === "Order" ? "Messages" : "Orders" });
    await expect(row(page, order)).toHaveCount(0);
  }
});

test("finds a refund by order, payment, status and dates", async ({ page }) => {
  const [mine, other] = [unique("FIND"), unique("OTHER")];
  await send(page, other);
  await send(page, mine);
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Refund paid")).toBeVisible();
  await drawer.getByText("Technical details").click();
  const payment = (await drawer.locator("dt:text-is('Payment ID') + dd").textContent())!;
  await closeDrawer(page);

  for (const words of [mine, mine.slice(0, 8).toLowerCase(), payment]) {
    await search(page).fill(words);
    await expect(row(page, other)).toBeHidden();
    await expect(row(page, mine)).toBeVisible();
  }
  await search(page).fill(mine);
  await page.getByLabel("Status").selectOption({ label: "Needs attention" });
  await expect(page.getByText("No jobs match")).toBeVisible();
  await page.getByLabel("Status").selectOption({ label: "Done" });
  await expect(row(page, mine)).toBeVisible();

  await page.getByLabel("Created", { exact: true }).selectOption({ label: "Choose dates" });
  await page.getByLabel("From day").fill(day(0));
  await page.getByLabel("To day").fill(day(0));
  await expect(row(page, mine)).toBeVisible();
  await page.reload(); // the search is in the address, so it can be shared
  await expect(page.getByLabel("From day")).toHaveValue(day(0));
  await expect(search(page)).toHaveValue(mine);
  await expect(row(page, mine)).toBeVisible();
  await page.getByLabel("From day").fill(day(-9));
  await page.getByLabel("To day").fill(day(-1));
  await expect(page.getByText("No jobs match")).toBeVisible();
  await page.getByLabel("From day").fill(day(2));
  await expect(page.getByText("The first day is after the last one")).toBeVisible();
  await page.getByLabel("Created", { exact: true }).selectOption("0");
  await expect(row(page, mine)).toBeVisible();
});

test("the search keeps every letter that is typed quickly, and Show all jobs empties it", async ({
  page,
}) => {
  await page.goto("/app/jobs");
  await search(page).pressSequentially("no-such-order-12345", { delay: 20 });
  await expect(page.getByText("No jobs match")).toBeVisible();
  await expect(page).toHaveURL(/q=no-such-order-12345$/);
  await expect(search(page)).toHaveValue("no-such-order-12345");
  await page.getByRole("button", { name: "Show all jobs" }).click();
  await expect(search(page)).toHaveValue("");
  await page.goto("/app/jobs?q=from-a-link");
  await expect(search(page)).toHaveValue("from-a-link");
});

test("a job that was closed stays closed when a filter changes in the same moment", async ({ page }) => {
  await send(page, unique("QUICK"));
  await page.evaluate(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    const kind = document.querySelector<HTMLSelectElement>("select[aria-label=Kind]")!;
    kind.value = "refund";
    kind.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(page).toHaveURL(/type=refund/);
  await expect(page).not.toHaveURL(/job=/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("asks before a retry, and it stays the same refund", async ({ page }) => {
  test.setTimeout(150_000);
  const order = unique("RETRY");
  await send(page, order, "Always fail");
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText("Needs attention").first()).toBeVisible({ timeout: 90_000 });
  const id = new URL(page.url()).searchParams.get("job");
  expect(id).toBeTruthy();
  await drawer.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("cannot be done twice")).toBeVisible();
  await page.getByRole("button", { name: "Retry refund" }).click();
  await expect(drawer.getByText("Somebody pressed Retry")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("job")).toBe(id);
  await closeDrawer(page);
  await search(page).fill(order);
  await expect(row(page, order)).toHaveCount(1);
});

test("says what to do when the server does not answer", async ({ page, problems }) => {
  await page.goto("/app/jobs");
  await expect(page.getByLabel("Status")).toBeVisible();
  await page.route("**/api/jobs", (r) => r.abort());
  await page.getByRole("button", { name: "New job" }).click();
  await page.getByRole("button", { name: "Send refund" }).click();
  await expect(page.getByText(/Sending the same request again with the same key/)).toBeVisible();
  await page.unroute("**/api/jobs");
  await expect(page.getByRole("heading", { name: "What happened" })).toBeVisible();
  problems.length = 0; // the cut connections are this test's own work
});
