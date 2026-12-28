import { expect, send, test, unique } from "./helpers";

// A payment service that forgot a payment cannot be ordered, so its answer is written down.
// Which jobs are missing is tested in api/test/jobs.test.ts.
test("Payment records names finished jobs that the payment service does not know", async ({ page }) => {
  const order = unique("LOST");
  await send(page, order);
  const job = {
    id: new URL(page.url()).searchParams.get("job"),
    order_id: order,
    type: "refund",
    amount_cents: null,
    currency: null,
    created_at: new Date().toISOString(),
  };
  const answer = (total: number) => ({
    json: { payments: [], total: 0, repeated_calls: 0, missing: { total, jobs: total ? [job] : [] } },
  });
  let total = 1;
  await page.route(/\/api\/ledger/, (r) => r.fulfill(answer(total)));
  await page.goto("/app/payments");
  await expect(page.getByRole("heading", { name: "1 finished job is not in these records" })).toBeVisible();
  await expect(page.getByText("Do not send it again before you have asked")).toBeVisible();
  await page.getByRole("button", { name: order, exact: true }).click();
  await expect(page.getByRole("dialog").getByText("What happened")).toBeVisible();

  total = 7;
  await page.goto("/app/payments");
  await expect(page.getByRole("heading", { name: "7 finished jobs are not in these records" })).toBeVisible();
  await expect(page.getByText("These are the newest 1.")).toBeVisible();
  total = 0;
  await page.goto("/app/payments");
  await expect(page.getByText("No payments yet")).toBeVisible();
  await expect(page.getByText("not in these records")).toHaveCount(0);
});
