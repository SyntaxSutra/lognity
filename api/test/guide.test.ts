import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { copyOnce } from "../src/copier.js";
import { loadSamples } from "../src/samples.js";
import { WebhookSender } from "../src/webhooks.js";
import { engine, fake, login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);
const copyAll = async () => {
  while ((await copyOnce(pool, engine)) > 0);
};

it("loads the samples once, and never over real refunds", async () => {
  await loadSamples(pool, engine);
  await loadSamples(pool, engine); // before the copy has seen them
  await copyAll();
  await loadSamples(pool, engine);
  expect(fake.keys.size).toBe(7);
  await reset();
  await engine.submit("u1:real-refund", { order_id: "A", amount_cents: 1, currency: "INR", reason: "" });
  await copyAll();
  await loadSamples(pool, engine);
  expect(fake.keys.size).toBe(1);
});

it("names the part that does not answer, without a login", async () => {
  const { app } = makeApp();
  expect((await request(app).get("/api/health").expect(200)).body).toEqual({
    ok: true,
    parts: { website: true, database: true, engine: true, payments: true },
  });
  fake.down = true;
  const { body } = await request(app).get("/api/health").expect(200);
  expect(body).toEqual({
    ok: false,
    parts: { website: true, database: true, engine: false, payments: false },
  });
});

it("raises an alert at three recent failures, without counting samples", async () => {
  const { app } = makeApp();
  const agent = await login(app);
  const fail = (id: string, key: string) => {
    const at = Date.now();
    fake.add("CREATED", id, {
      at,
      key,
      payload: { order_id: id, amount_cents: 1, currency: "INR", reason: "" },
    });
    fake.add("DEAD", id, { at, error: "HTTP 503", maybe_paid: false });
  };
  const alert = async () => {
    await copyAll();
    return (await agent.get("/api/status").expect(200)).body.alert;
  };
  for (const n of [1, 2, 3]) fail(`job-s${n}`, `u0:sample-${n}`);
  fail("job-1", "u1:a");
  fail("job-2", "u1:b");
  expect(await alert()).toBeNull();
  fail("job-3", "u1:c");
  expect(await alert()).toEqual({ failed: 3, minutes: 15, error: "HTTP 503", type: "refund" });
});

it("ticks the checklist from what really happened", async () => {
  const { app } = makeApp();
  const admin = await login(app);
  const list = async () => {
    await copyAll();
    return (await admin.get("/api/checklist").expect(200)).body;
  };
  await loadSamples(pool, engine);
  for (const { id } of [...fake.keys.values()]) fake.add("DONE", id, { payment_id: "pay-1" });
  expect(await list()).toEqual({ refund: false, crash: false, key: false, webhook: false, call: false });

  const { id } = (
    await admin
      .post("/api/jobs")
      .set("Idempotency-Key", "checklist-1")
      .send({ type: "refund", order_id: "A", amount_cents: 1, currency: "INR" })
  ).body;
  fake.add("DONE", id, { payment_id: "pay-9" });
  const { key } = (await admin.post("/api/business/keys").send({ name: "Key", can_write: true }).expect(201))
    .body;
  const hook = (await admin.post("/api/business/webhooks").send({ url: "inbox:test" }).expect(201)).body;
  await admin.post(`/api/business/webhooks/${hook.id}/test`).expect(202);
  // The inbox works even where private addresses are not allowed.
  const sender = new WebhookSender(pool, "m".repeat(32), false);
  await sender.sendDue();
  await sender.idle();
  await request(app).get("/v1/me").set("Authorization", `Bearer ${key}`).expect(200);
  expect(await list()).toEqual({ refund: true, crash: false, key: true, webhook: true, call: true });
});
