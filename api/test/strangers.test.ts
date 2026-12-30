// A server that is open to people whom nobody invited: only with a checked email, and with limits.
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { copyOnce } from "../src/copier.js";
import { deleteAccount, describe } from "../src/delete-account.js";
import { providers } from "../src/signin.js";
import { tidy } from "../src/tidy.js";
// @ts-expect-error plain JavaScript, shared with the browser tests
import { fakeSignIn } from "../../tests/fake_sign_in.mjs";
import { engine, fake, login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

const world = fakeSignIn();
let base = "";
beforeAll(async () => {
  await setUp();
  await new Promise<void>((r) => world.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(world.server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  world.server.close();
  await tearDown();
});
beforeEach(reset);

const PASSWORD = "correct horse";
const open = async (strangers = {}, options = {}) => {
  const { app } = makeApp({
    signup: true,
    signupPassword: false,
    strangers: {
      accountsPerDay: 50,
      jobsPerDay: 3,
      changesPerMinute: 1000,
      setupsPerHour: 1000,
      ...strangers,
    },
    signIn: providers({ github: { id: "h-id", secret: "github-secret" } }, base),
    ...options,
  });
  return { app, owner: await login(app, "owner@example.com", "admin") };
};
type App = Awaited<ReturnType<typeof open>>["app"];
// As far as the way back from GitHub, so that many can take the last step at once.
const arrive = async (app: App, id: number, invite?: string) => {
  const agent = request.agent(app);
  world.person = { id: String(id), email: `p${id}@example.com`, verified: true };
  const { url } = (
    await agent
      .post("/api/auth/with/github/start")
      .send(invite ? { invite } : {})
      .expect(200)
  ).body;
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
  return { agent, back: back.pathname + back.search };
};
const enter = async ({ agent, back }: Awaited<ReturnType<typeof arrive>>) => ({
  agent,
  to: (await agent.get(back).expect(303)).headers.location as string,
});
const join = async (app: App, id: number, invite?: string) => enter(await arrive(app, id, invite));
const inviteFrom = async (owner: ReturnType<typeof request.agent>) => {
  const { body } = await owner.post("/api/admin/invites").send({ role: "viewer" }).expect(201);
  return String(body.url).split("#")[1]!;
};
const refund = { type: "refund", order_id: "ORD-1", amount_cents: 500, currency: "INR" };
const message = { type: "message", order_id: "ORD-1", note: "On its way" };
const count = async (table: string) =>
  (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
const keyOf = async (agent: ReturnType<typeof request.agent>) =>
  (await agent.post("/api/business/keys").send({ name: "k", can_write: true }).expect(201)).body.key;
const sender = (app: App, key: string) => (id: string, job: object) =>
  request(app).post("/v1/jobs").set("Authorization", `Bearer ${key}`).set("Idempotency-Key", id).send(job);

it("tells everybody whom to ask about their data", async () => {
  const { app } = await open({}, { contact: "hello@example.com" });
  expect((await request(app).get("/api/setup")).body.contact).toBe("hello@example.com");
});

it("opens accounts with GitHub, and with a password only for people with an invitation", async () => {
  const { app, owner } = await open();
  expect((await request(app).get("/api/setup")).body).toMatchObject({ signup: true, signupPassword: false });
  const account = { email: "new@example.com", password: PASSWORD };
  const no = await request(app).post("/api/auth/register").send(account).expect(403);
  expect(no.body.code).toBe("use_sign_in");
  expect(await count("users")).toBe(1);

  expect((await join(app, 1)).to).toBe("/app");
  const invite = await inviteFrom(owner);
  await request(app)
    .post("/api/auth/register")
    .send({ ...account, invite })
    .expect(201);
  expect(await count("businesses")).toBe(2); // the owner's, and the one of the stranger
});

it("makes no more accounts in a day than it should, also when many arrive at once", async () => {
  const { app, owner } = await open({ accountsPerDay: 3 }, { signupPassword: true });
  const codes = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      request(app)
        .post("/api/auth/register")
        .send({ email: `many${i}@example.com`, password: PASSWORD })
        .then((r) => r.status),
    ),
  );
  expect(codes.filter((c) => c === 201)).toHaveLength(3);
  expect(codes.filter((c) => c === 429)).toHaveLength(5);
  expect((await join(app, 7)).to).toBe("/login?problem=full_today&with=github");
  expect(await count("users")).toBe(4); // nothing is left behind
  expect(await count("businesses")).toBe(4);
  // An invitation is the owner's own decision.
  expect((await join(app, 8, await inviteFrom(owner))).to).toBe("/app");
});

it("counts right when a crowd comes back from GitHub at the same moment", async () => {
  const { app } = await open({ accountsPerDay: 3 });
  const crowd = [];
  for (let i = 1; i <= 8; i++) crowd.push(await arrive(app, i));
  const ends = (await Promise.all(crowd.map(enter))).map((x) => x.to);
  expect(ends.filter((to) => to === "/app")).toHaveLength(3);
  expect(ends.filter((to) => to.includes("full_today"))).toHaveLength(5);
  expect(await count("users")).toBe(4);
});

it("limits the jobs of a stranger's business, of every kind, and never the owner's", async () => {
  const { app, owner } = await open();
  const { agent } = await join(app, 1);
  const send = sender(app, await keyOf(agent));
  const codes = await Promise.all(
    Array.from({ length: 9 }, (_, i) =>
      send(`burst-000${i}`, i % 2 ? refund : message).then((r) => ({ i, code: r.status })),
    ),
  );
  const taken = codes.filter((c) => c.code === 201);
  expect(taken).toHaveLength(3);
  expect(fake.events).toHaveLength(3); // the engine never heard of the others
  const no = (await send("late-0001", refund).expect(422)).body;
  expect(no).toMatchObject({ code: "daily_jobs", next: expect.stringContaining("same key") });

  // Whoever got no answer asks again, and must hear that the job is there.
  for (const { i } of taken) await send(`burst-000${i}`, i % 2 ? refund : message).expect(200);
  while ((await copyOnce(pool, engine)) > 0);
  await pool.query("DELETE FROM job_slots WHERE key LIKE $1", [`%burst-000${taken[0]!.i}`]);
  await pool.query("INSERT INTO job_slots (key, business_id) SELECT 'x', business_id FROM job_slots LIMIT 1");
  await send(`burst-000${taken[0]!.i}`, taken[0]!.i % 2 ? refund : message).expect(200); // known from the log

  // The dashboard is no way around it, and an admin cannot raise it.
  await agent.post("/api/jobs").set("Idempotency-Key", "dash-0001").send(refund).expect(422);
  await agent.put("/api/business").send({ name: "Mine", daily_jobs: 1000 }).expect(400);

  const mine = sender(app, await keyOf(owner));
  for (let i = 0; i < 6; i++) await mine(`owner-000${i}`, message).expect(201);
});

it("does not count a job that was refused, and counts again after a day", async () => {
  const { app } = await open();
  const { agent } = await join(app, 1);
  await agent.put("/api/business").send({ name: "Mine", daily_limit_cents: 600 }).expect(200);
  const send = sender(app, await keyOf(agent));
  await send("one-0001", refund).expect(201);
  for (let i = 0; i < 4; i++)
    expect((await send(`refused-000${i}`, refund).expect(422)).body.code).toBe("daily_limit");
  expect(await count("job_slots")).toBe(1);
  await send("two-0001", message).expect(201);
  await send("three-0001", message).expect(201);
  await send("four-0001", message).expect(422);

  await pool.query("UPDATE job_slots SET at = at - interval '25 hours'");
  await send("four-0001", message).expect(201);
  await tidy(pool);
  expect(await count("job_slots")).toBe(4); // still needed, in case the copy of the log is behind
  await pool.query("UPDATE job_slots SET at = at - interval '25 hours'");
  await tidy(pool);
  expect(await count("job_slots")).toBe(1);
});

it("slows down an address that changes too much, and lets it look on", async () => {
  const { app } = await open({ changesPerMinute: 12 });
  const { agent } = await join(app, 1);
  const codes = [];
  for (let i = 0; i < 15; i++)
    codes.push((await agent.post("/api/business/keys").send({ name: "k", can_write: false })).status);
  expect(codes).toContain(201);
  expect(codes.at(-1)).toBe(429);
  await agent.get("/api/me").expect(200);
});

it("limits refund links by the day, also through a key", async () => {
  const { app, owner } = await open();
  const { agent } = await join(app, 1);
  const input = { order_id: "ORD-1", amount_cents: 500, currency: "INR" };
  const key = await keyOf(agent);
  const byKey = () => request(app).post("/v1/refund_links").set("Authorization", `Bearer ${key}`).send(input);
  await agent.post("/api/business/links").send(input).expect(201);
  await byKey().expect(201);
  await byKey().expect(201);
  expect((await byKey().expect(422)).body.code).toBe("daily_links");
  await agent.post("/api/business/links").send(input).expect(422);
  for (let i = 0; i < 5; i++) await owner.post("/api/business/links").send(input).expect(201);
  await pool.query("UPDATE refund_links SET created_at = created_at - interval '25 hours'");
  await byKey().expect(201);
});

it("stops one business from sending test messages without end, and no other", async () => {
  const { app } = await open({ setupsPerHour: 5 });
  const [{ agent }, other] = [await join(app, 1), await join(app, 2)];
  const { id } = (
    await agent.post("/api/business/webhooks").send({ url: "https://shop.example/hook" }).expect(201)
  ).body;
  for (let i = 0; i < 4; i++) await agent.post(`/api/business/webhooks/${id}/test`).expect(202);
  await agent.post(`/api/business/webhooks/${id}/test`).expect(429);
  await agent.post("/api/admin/invites").send({ role: "viewer" }).expect(429);
  await agent.get("/api/business").expect(200);
  await keyOf(other.agent);
});

it("deletes an account with everything that would still open a door", async () => {
  const { app, owner } = await open();
  const { agent } = await join(app, 1);
  await agent.put("/api/business").send({ name: "Gone soon" }).expect(200);
  const key = await keyOf(agent);
  await agent.post("/api/business/webhooks").send({ url: "https://shop.example/hook" }).expect(201);
  const link = (
    await agent
      .post("/api/business/links")
      .send({ order_id: "ORD-9", amount_cents: 500, currency: "INR" })
      .expect(201)
  ).body.url as string;
  const invite = String((await agent.post("/api/admin/invites").send({ role: "viewer" })).body.url).split(
    "#",
  )[1]!;
  await sender(app, key)("kept-0001", refund).expect(201);
  while ((await copyOnce(pool, engine)) > 0);

  // The preview says it all and changes nothing.
  const plan = await deleteAccount(pool, " P1@example.com", false);
  expect(plan).toMatchObject({ closed: ["Gone soon"], handed: [], left: 0, inLog: 0 });
  expect(describe(plan, false)).toContain("Nothing has changed yet");
  expect(describe(plan, false)).not.toContain("p1@example.com");
  await agent.get("/api/me").expect(200);
  await sender(app, key)("kept-0001", refund).expect(200);

  expect(await deleteAccount(pool, "p1@example.com", true)).toEqual(plan);
  await agent.get("/api/me").expect(401);
  await sender(app, key)("late-0001", refund).expect(401);
  await request(app)
    .get(`/api/links/${link.split("/r/")[1]}`)
    .expect(404);
  await request(app).get(`/api/invites/${invite}`).expect(404);
  for (const table of ["webhook_endpoints", "refund_links", "identities", "invites"])
    expect(await count(table)).toBe(0);
  expect(await count("jobs")).toBe(1); // the record that stops a second payment

  // The email is nowhere any more, and what happened still is.
  const { rows } = await pool.query("SELECT email, action, target FROM audit_log ORDER BY id");
  expect(JSON.stringify(rows)).not.toContain("p1@example.com");
  expect(rows).toContainEqual(
    expect.objectContaining({ email: `deleted account ${plan.id}`, action: "key.create" }),
  );
  expect(rows.at(-1)).toMatchObject({ action: "user.delete", target: `deleted account ${plan.id}` });
  await owner.get("/api/me").expect(200);

  // The same person may come back, as somebody new.
  const again = await join(app, 1);
  expect((await again.agent.get("/api/me").expect(200)).body.business.name).toBe("My business");
  expect((await again.agent.get("/api/jobs").expect(200)).body.jobs).toEqual([]);
});

it("leaves a shared business to the others, and never deletes the owner", async () => {
  const { app } = await open();
  const boss = await join(app, 1);
  const secret = String(
    (await boss.agent.post("/api/admin/invites").send({ role: "viewer" }).expect(201)).body.url,
  ).split("#")[1]!;
  const { agent: viewer } = await join(app, 2, secret);
  const key = await keyOf(boss.agent);
  expect(await deleteAccount(pool, "p1@example.com", true)).toMatchObject({
    closed: [],
    handed: [{ business: "My business", to: "p2@example.com" }],
  });
  expect((await viewer.get("/api/me")).body.business.role).toBe("admin");
  await sender(app, key)("shared-0001", refund).expect(201);

  await expect(deleteAccount(pool, "owner@example.com", true)).rejects.toThrow("owner of the server");
  await expect(deleteAccount(pool, "nobody@example.com", true)).rejects.toThrow("no account");
});

it("lets the audit log forget an email, and nothing else", async () => {
  await open();
  await pool.query(
    "INSERT INTO audit_log (email, action, target) VALUES ('a@example.com', 'x', 'b@example.com')",
  );
  const change = (set: string) => pool.query(`UPDATE audit_log SET ${set}`);
  for (const set of [
    "email = 'b@example.com'",
    "target = 'somebody else'",
    "target = NULL",
    "action = 'y'",
    "at = now()",
    "email = 'deleted account 1', action = 'y'",
    "detail = '{}'",
    "business_id = 7",
  ])
    await expect(change(set), set).rejects.toThrow("cannot be changed");
  await expect(pool.query("DELETE FROM audit_log")).rejects.toThrow("cannot be changed");
  await change("email = 'deleted account 1'");
});
