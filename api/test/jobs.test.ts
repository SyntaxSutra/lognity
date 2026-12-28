// The API that other apps use: one shape for refunds, payments, orders and messages.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { copyOnce, rebuildCopy } from "../src/copier.js";
import { STATUS_STATES } from "../src/job.js";
import { engine, fake, login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);

const refund = { type: "refund", order_id: "ORD-1", amount_cents: 500, currency: "INR" };
const payment = { ...refund, type: "payment" };
const message = { type: "message", order_id: "ORD-1", note: "Your parcel is on its way" };
async function shop(options = {}, limit: number | null = null) {
  const { app } = makeApp(options);
  const admin = await login(app);
  await admin.put("/api/business").send({ name: "Shop", daily_limit_cents: limit }).expect(200);
  const { key } = (await admin.post("/api/business/keys").send({ name: "k", can_write: true }).expect(201))
    .body;
  const as = (method: "get" | "post", path: string) =>
    request(app)[method](`/v1${path}`).set("Authorization", `Bearer ${key}`);
  return {
    app,
    admin,
    as,
    send: (k: string, body: object, path = "/jobs") => as("post", path).set("Idempotency-Key", k).send(body),
  };
}
const copyAll = async () => {
  while ((await copyOnce(pool, engine)) > 0);
};

it("takes all four kinds, and gives each one back in the same shape", async () => {
  const s = await shop();
  for (const [i, job] of [refund, payment, { type: "order", order_id: "ORD-1" }, message].entries()) {
    const { body } = await s.send(`kind-000${i}`, job).expect(201);
    expect(body).toMatchObject({
      note: "",
      amount_cents: null,
      currency: null,
      ...job,
      status: "waiting",
      idempotency_key: `kind-000${i}`,
      result_id: null,
    });
    expect((await s.as("get", `/jobs/${body.id}`).expect(200)).body).toMatchObject(body);
  }
  await copyAll();
  const types = async (query: string) =>
    (await s.as("get", `/jobs?${query}`).expect(200)).body.jobs.map((j: any) => j.type);
  expect(await types("")).toEqual(["message", "order", "payment", "refund"]);
  expect(await types("type=order")).toEqual(["order"]);
  expect((await s.admin.get("/api/jobs?type=message").expect(200)).body).toMatchObject({
    total: 1,
    jobs: [{ type: "message", amount_cents: null }],
  });
  await rebuildCopy(pool, engine);
  expect(await types("")).toEqual(["message", "order", "payment", "refund"]);
});

it("refuses a job that makes no sense, and always says what to do next", async () => {
  const s = await shop();
  for (const [job, field] of [
    [{ order_id: "ORD-1" }, "type"],
    [{ ...refund, type: "gift" }, "type"],
    [{ type: "refund", order_id: "A" }, "amount_minor"],
    [{ type: "payment", order_id: "A", currency: "INR" }, "amount_minor"],
    [{ type: "refund", order_id: "A", amount_cents: 1 }, "currency"],
    [{ ...message, currency: "INR" }, "amount_minor"],
    [{ ...message, order_total_cents: 5 }, "order_total_cents"],
    [{ type: "message" }, "order_id"],
    [{ ...refund, card_number: "4111111111111111" }, "card_number"],
    [{ ...message, note: "x".repeat(201) }, "note"],
  ] as const) {
    const { body } = await s.send("wrong-0001", job).expect(400);
    expect(body, JSON.stringify(job)).toMatchObject({ code: "bad_request", next: expect.any(String) });
    expect(body.error).toContain(field);
  }
  expect(fake.events).toHaveLength(0);
  const errors = [
    await s.as("post", "/jobs").send(refund).expect(400),
    await s.as("get", "/jobs/job-99").expect(404),
    await s.as("get", "/nothing").expect(404),
    await s.as("get", "/jobs?from=yesterday").expect(400),
    await request(s.app).get("/v1/jobs").expect(401),
    await s.as("post", "/jobs").set("Content-Type", "application/json").send("{").expect(400),
    await s.send("large-0001", { note: "x".repeat(20_000) }).expect(413),
  ];
  fake.down = true;
  errors.push(await s.send("down-00001", refund).expect(503));
  for (const { body } of errors)
    expect(body).toEqual({
      code: expect.any(String),
      error: expect.any(String),
      next: expect.any(String),
      ...(body.retry && { retry: true }),
    });
});

it("keeps one key for one job, whichever address it came through", async () => {
  const s = await shop();
  const { id } = (await s.send("same-00001", refund).expect(201)).body;
  expect((await s.send("same-00001", refund).expect(200)).body.id).toBe(id);
  expect((await s.send("same-00001", { ...refund, type: undefined }, "/refunds").expect(200)).body.id).toBe(
    id,
  );
  // The same key with another kind must never pass for the first job.
  for (const other of [payment, message, { ...refund, note: "changed" }])
    expect((await s.send("same-00001", other).expect(409)).body.code).toBe("key_reused");
  expect(fake.events).toHaveLength(1);
});

it("shows only refunds at the older address", async () => {
  const s = await shop();
  const { id } = (await s.send("older-0001", payment).expect(201)).body;
  await s.send("older-0002", refund).expect(201);
  await copyAll();
  expect((await s.as("get", "/refunds").expect(200)).body.refunds).toMatchObject([
    { status: "processing", amount_cents: 500 },
  ]);
  await s.as("get", `/refunds/${id}`).expect(404);
  for (const action of ["retry", "cancel"]) await s.as("post", `/refunds/${id}/${action}`).expect(404);
  expect(fake.touched).toEqual([]);
});

it("uses five words for the engine's eight states, and searches with them", async () => {
  expect(Object.values(STATUS_STATES).flat().sort()).toEqual([
    "CANCELLED",
    "DEAD",
    "DONE",
    "PENDING",
    "RECONCILING",
    "RETRY_WAIT",
    "RUNNING",
    "UNKNOWN",
  ]);
  const s = await shop();
  for (const [i, [type, status]] of [
    ["RETRY_WAIT", "waiting"],
    ["UNKNOWN", "processing"],
    ["DONE", "done"],
    ["DEAD", "needs_attention"],
    ["CANCELLED", "cancelled"],
  ].entries()) {
    const { id } = (await s.send(`state-000${i}`, refund).expect(201)).body;
    fake.add(type!, id, { at: Date.now() });
    await copyAll();
    expect((await s.as("get", `/jobs/${id}`).expect(200)).body.status).toBe(status);
    expect((await s.as("get", `/jobs?status=${status}`).expect(200)).body.jobs.map((j: any) => j.id)).toEqual(
      [id],
    );
  }
});

it("tells the story of a job, and finds it between two moments", async () => {
  const s = await shop();
  const { id } = (await s.send("story-0001", refund).expect(201)).body;
  for (const [type, data] of [
    ["RUNNING", { attempt: 1 }],
    ["UNKNOWN", { error: "no reply", next_run_ms: 1_700_000_009_000 }],
    ["RECONCILING", {}],
    ["DONE", { by_lookup: true, payment_id: "pay-1" }],
  ] as const)
    fake.add(type, id, data);
  await copyAll();
  const { body } = await s.as("get", `/jobs/${id}`).expect(200);
  expect(body).toMatchObject({ status: "done", result_id: "pay-1" });
  expect(body.timeline.map((t: any) => t.event)).toEqual([
    "created",
    "started",
    "unclear",
    "checking",
    "done",
  ]);
  expect(body.timeline[2]).toMatchObject({ error: "no reply", next_try_at: "2023-11-14T22:13:29.000Z" });
  expect(body.timeline[4].text).toContain("nothing was done twice");
  const at = Date.parse(body.created_at);
  const count = async (from: number, to: number) =>
    (
      await s
        .as("get", `/jobs?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`)
        .expect(200)
    ).body.jobs.length;
  expect([await count(at, at + 1), await count(at + 1, at + 9), await count(at - 9, at)]).toEqual([1, 0, 0]);
});

it("counts refunds and payments of an order apart, but both towards the daily limit", async () => {
  const s = await shop({}, 1200);
  await s.send("limit-0001", { ...payment, order_total_cents: 500 }).expect(201);
  await s.send("limit-0002", { ...refund, order_total_cents: 500 }).expect(201); // paying first must not block the refund
  expect((await s.send("limit-0003", { ...payment, order_total_cents: 500 }).expect(422)).body.code).toBe(
    "over_order_total",
  );
  expect((await s.send("limit-0004", { ...payment, order_id: "ORD-2" }).expect(422)).body.code).toBe(
    "daily_limit",
  );
  await s.send("limit-0005", { ...message, amount_cents: 9_000, currency: "INR" }).expect(201); // moves no money
  expect((await s.admin.get("/api/business").expect(200)).body.spent).toEqual([
    { currency: "INR", cents: 1000 },
  ]);
});

it("takes no simulated faults outside demo mode", async () => {
  const s = await shop({ demoMode: false });
  for (const [path, body] of [
    ["/jobs", refund],
    ["/refunds", { ...refund, type: undefined }],
  ] as const)
    expect(
      (await s.send("demo-00001", { ...body, simulate: "lose_reply" }, path).expect(400)).body.code,
    ).toBe("demo_only");
  expect(fake.events).toHaveLength(0);
});

it("remembers what a key was for, even if the engine never got the first request", async () => {
  const s = await shop();
  fake.down = true;
  await s.send("never-0001", refund).expect(503);
  fake.down = false;
  expect((await s.send("never-0001", payment).expect(409)).body.code).toBe("key_reused");
  await s.send("never-0001", refund).expect(201);
});

it("counts jobs between the moments that the page names", async () => {
  const s = await shop();
  for (const [i, at] of [
    "2026-12-23T18:29:59Z",
    "2026-12-23T18:30:00Z",
    "2026-12-24T18:29:59Z",
    "2026-12-25T18:30:00Z",
  ].entries()) {
    const { body } = await s.send(`day-00000${i}`, refund).expect(201);
    await copyOnce(pool, engine);
    await pool.query("UPDATE jobs SET created_at = $2 WHERE id = $1", [body.id, at]);
  }
  const midnights = "2026-12-23T18:30:00.000Z,2026-12-24T18:30:00.000Z,2026-12-25T18:30:00.000Z"; // in India
  expect((await s.admin.get(`/api/overview?days=${midnights}`).expect(200)).body.days).toEqual([2, 0]);
  expect((await s.admin.get("/api/overview").expect(200)).body.days).toEqual([]);
  for (const bad of [
    "yesterday,today",
    "2026-12-23T18:30:00.000Z",
    Array(20).fill("2026-12-23T18:30:00.000Z").join(","),
    "';--",
  ])
    await s.admin.get(`/api/overview?days=${encodeURIComponent(bad)}`).expect(400);
});

it("counts a job towards the limits, even if the database forgot it", async () => {
  const s = await shop();
  await s.send("lost-00001", { ...refund, order_total_cents: refund.amount_cents }).expect(201);
  const other = (await s.admin.post("/api/businesses").send({ name: "Other" }).expect(201)).body.id;
  await s.admin
    .post("/api/jobs")
    .set("Lognity-Business", String(other))
    .set("Idempotency-Key", "lost-00003")
    .send(refund)
    .expect(201);
  await pool.query("TRUNCATE reservations"); // as after a restore from an older database
  await copyAll();
  expect((await pool.query("SELECT business_id::int AS b FROM reservations ORDER BY 1")).rows).toEqual([
    { b: 1 },
    { b: other },
  ]); // each at its own
  expect(
    (await s.send("lost-00002", { ...refund, order_total_cents: refund.amount_cents }).expect(422)).body.code,
  ).toBe("over_order_total");
});

// What tools/backup.sh does: an older log with a new name, and a base for the numbers.
it("keeps messages new and payments apart after a restore gave out the same numbers again", async () => {
  const s = await shop();
  await s.admin.post("/api/business/webhooks").send({ url: "inbox:test" }).expect(201);
  const lost = (await s.send("before-0001", refund).expect(201)).body.id;
  await copyAll();
  fake.ledger = [{ job_id: lost, key: fake.events[0]!.data.key, payment_id: "pay-1", calls: 1 }];

  fake.logId = "log-b"; // the backup was from before that job
  fake.events = [];
  fake.keys.clear();
  await pool.query("INSERT INTO webhook_cursor (log_id, seq, base) VALUES ('log-b', 0, 1000000000)");
  const other = (await s.admin.post("/api/businesses").send({ name: "Other" }).expect(201)).body.id;
  const seen = async (business: number) =>
    (await s.admin.get("/api/ledger").set("Lognity-Business", String(business)).expect(200)).body.payments;
  const { id } = (
    await s.admin
      .post("/api/jobs")
      .set("Lognity-Business", String(other))
      .set("Idempotency-Key", "other-0001")
      .send(refund)
      .expect(201)
  ).body;
  await copyAll();
  expect(id).toBe(lost); // the same number, now for another business
  expect(await seen(other)).toEqual([]);

  const again = (await s.send("before-0001", refund).expect(201)).body.id;
  await copyAll();
  expect(await seen(1)).toMatchObject([{ payment_id: "pay-1", job_id: again }]);
  const { rows } = await pool.query(
    "SELECT event_id, body::json ->> 'sequence' AS n FROM webhook_deliveries ORDER BY id",
  );
  expect(new Set(rows.map((r) => r.event_id)).size).toBe(2);
  expect(rows.map((r) => Number(r.n))).toEqual([1, 1_000_000_002]);
});

it("takes amount_minor and its older name, and sees that they are the same job", async () => {
  const { app } = makeApp();
  const agent = await login(app, "a@example.com", "admin");
  const { key } = (await agent.post("/api/business/keys").send({ name: "k", can_write: true })).body;
  const send = (path: string, name: string, body: object) =>
    request(app)
      .post(`/v1/${path}`)
      .set({ Authorization: `Bearer ${key}`, "Idempotency-Key": name })
      .send(body);
  const job = { type: "refund", order_id: "ORD-1", currency: "INR" };
  const made = await send("jobs", "return-0001", {
    ...job,
    amount_minor: 49900,
    order_total_minor: 60000,
  }).expect(201);
  expect(made.body).toMatchObject({ amount_minor: 49900, amount_cents: 49900 });
  // The app was updated between two tries, or not yet: the same job both times.
  expect(
    (await send("jobs", "return-0001", { ...job, amount_cents: 49900, order_total_cents: 60000 }).expect(200))
      .body.id,
  ).toBe(made.body.id);
  await send("jobs", "return-0002", { ...job, amount_minor: 20000, order_total_minor: 60000 }).expect(422); // the total counts under both names
  await send("refunds", "return-0003", { order_id: "ORD-2", amount_minor: 100, currency: "INR" }).expect(201);
  await send("refund_links", "return-0004", { order_id: "ORD-3", amount_minor: 100, currency: "INR" }).expect(
    201,
  );
  const error = async (body: object) => (await send("jobs", "return-0005", body).expect(400)).body.error;
  expect(await error({ ...job, amount_minor: 1, amount_cents: 2 })).toMatch(/^amount_minor: is not the same/);
  expect(await error(job)).toMatch(/^amount_minor: a refund needs an amount/);
  expect(await error({ ...job, amount_minor: -5 })).toMatch(/^amount_minor/);
  expect(await error({ ...job, amount_cents: -5 })).toMatch(/^amount_cents/);
});

it("does not count demos as work done, and can hide them", async () => {
  const { app } = makeApp();
  const agent = await login(app);
  const add = async (key: string, order_id: string) => {
    await engine.submit(key, { order_id, amount_cents: 100, currency: "INR", reason: "", platform_id: 1 });
    await copyOnce(pool, engine);
  };
  const overview = async () =>
    (await agent.get("/api/overview?days=2000-01-01T00:00:00Z,2100-01-01T00:00:00Z").expect(200)).body;
  const orders = async (q: string) =>
    (await agent.get(`/api/jobs?${q}`).expect(200)).body.jobs
      .map((j: any) => `${j.order_id} ${j.test}`)
      .sort();
  await add("u0:sample-1", "S-1");
  await add("b1u1:lab-0a0b", "LAB-1");
  await add("b1u1:play-0a0b", "PLAY-1");
  expect(await overview()).toMatchObject({ counts: { PENDING: 3 }, days: [3], tests: 3, only_tests: true });
  await add("p1:lab-looks-like-one", "ORD-1"); // from an app, whatever it calls its keys
  expect(await overview()).toMatchObject({
    counts: { PENDING: 1 },
    days: [1],
    tests: 3,
    only_tests: false,
    recent: [{ order_id: "ORD-1" }],
  });
  expect(await orders("tests=hide")).toEqual(["ORD-1 false"]);
  expect(await orders("")).toEqual(["LAB-1 true", "ORD-1 false", "PLAY-1 true", "S-1 true"]);
});

it("says when a finished job is not in the payment company's records, and gives no false alarm", async () => {
  const s = await shop();
  const paidAt = 1_700_000_000_000;
  const done = async (key: string, at: number) => {
    const { id } = (await s.send(key, refund).expect(201)).body;
    const made = fake.events.at(-1)!;
    made.data.at = at;
    fake.add("DONE", id, { at: at + 5, payment_id: `pay-${key}` });
    return { id, line: { job_id: id, key: made.data.key, payment_id: `pay-${key}`, calls: 1, at: at + 5 } };
  };
  const missing = async (query = "", business = 1) =>
    (await s.admin.get(`/api/ledger${query}`).set("Lognity-Business", String(business)).expect(200)).body
      .missing;
  const nothing = { total: 0, jobs: [] };

  const a = await done("first-0001", paidAt);
  const b = await done("second-0001", paidAt + 3_600_000);
  await s.send("waiting-0001", refund).expect(201); // not done, so nobody expects a payment
  await copyAll();
  fake.ledger = [b.line, a.line];
  expect(await missing()).toEqual(nothing);

  fake.ledger = [b.line];
  expect(await missing()).toMatchObject({
    total: 1,
    jobs: [{ id: a.id, order_id: "ORD-1", type: "refund" }],
  });
  expect(await missing("?q=pay-second")).toEqual(nothing); // a search hides lines on purpose
  const other = (await s.admin.post("/api/businesses").send({ name: "Other" }).expect(201)).body.id;
  await s.admin // newer than the missing one, so only the business can be what hides it
    .post("/api/jobs")
    .set("Lognity-Business", String(other))
    .set("Idempotency-Key", "other-0001")
    .send(refund)
    .expect(201);
  await copyAll();
  expect(await missing("", other)).toEqual(nothing);

  // The list was cut off, so the older job may well be behind its end. A newer one may not.
  for (const cut of [{ total: 9 }, { complete: false }]) {
    fake.ledgerSays = cut;
    fake.ledger = [b.line];
    expect(await missing()).toEqual(nothing);
    fake.ledger = [a.line];
    expect(await missing()).toMatchObject({ total: 1, jobs: [{ id: b.id }] });
    fake.ledger = [];
    expect(await missing()).toEqual(nothing);
  }

  // A job that is paid while the list is on its way.
  fake.ledgerSays = {};
  fake.ledger = [b.line, a.line];
  fake.whileLedgerIsRead = async () => {
    await done("during-0001", paidAt + 7_200_000);
    await copyAll();
  };
  expect(await missing()).toEqual(nothing);
});
