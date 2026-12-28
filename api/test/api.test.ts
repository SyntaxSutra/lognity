import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { copyOnce, rebuildCopy } from "../src/copier.js";
import { engine, fake, login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";
import type { createApp } from "../src/app.js";

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);
const refund = { type: "refund", order_id: "ORD-1", amount_cents: 500, currency: "INR", note: "broken" };
const send = (agent: any, key: string, body: object = refund) =>
  agent.post("/api/jobs").set("Idempotency-Key", key).send(body);
const dump = async () => ({
  jobs: (await pool.query("SELECT * FROM jobs ORDER BY id")).rows,
  events: (await pool.query("SELECT * FROM events ORDER BY seq")).rows,
});
function fullStory() {
  fake.add("CREATED", "job-1", {
    key: "k",
    payload: { order_id: "ORD-1", amount_cents: 500, currency: "INR", reason: "broken", user_id: 1 },
  });
  fake.add("RUNNING", "job-1", { attempt: 1 });
  fake.add("RETRY_WAIT", "job-1", {
    failures: 1,
    error: "busy",
    maybe_paid: false,
    next_run_ms: 1_700_000_009_000,
  });
  fake.add("PAUSED", "engine", { by: "ann" });
  fake.add("RUNNING", "job-1", { attempt: 2 });
  fake.add("RECOVERED", "job-1");
  fake.add("RECONCILING", "job-1", { lookup: 1 });
  fake.add("DONE", "job-1", { payment_id: "pay-1", by_lookup: true });
}

describe("login", () => {
  it("registers, logs in, logs out", async () => {
    const { app } = makeApp();
    const agent = await login(app, "Me@Example.com");
    expect((await agent.get("/api/me").expect(200)).body.email).toBe("me@example.com");
    await agent.post("/api/auth/logout").expect(204);
    await agent.get("/api/me").expect(401);
    await agent.post("/api/auth/login").send({ email: "me@example.com", password: "wrong pass" }).expect(401);
    await agent
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: "wrong pass" })
      .expect(401);
    await agent
      .post("/api/auth/login")
      .send({ email: "me@example.com", password: "correct horse" })
      .expect(200);
    await agent.get("/api/me").expect(200);
  });
  it("does not store the password or the session token", async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: "a@example.com", password: "correct horse" });
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const token = cookie.split("=")[1]!.split(";")[0]!;
    const rows = await pool.query("SELECT u::text AS u, s::text AS s FROM users u, sessions s");
    expect(JSON.stringify(rows.rows)).not.toContain("correct horse");
    expect(JSON.stringify(rows.rows)).not.toContain(token);
  });
  it("refuses passwords that a guesser tries first", async () => {
    const { app } = makeApp();
    const send = (password: string) =>
      request(app).post("/api/auth/register").send({ email: "a@example.com", password });
    for (const weak of [
      "1234567890",
      "0123456789",
      "password123",
      "Password1!",
      "P@ssw0rd2026",
      "qwertyuiop",
      "aaaaaaaaaaaa",
      "abababababab",
      "admin12345",
      "Lognity2026",
      "welcome123!",
    ])
      expect((await send(weak).expect(400)).body.error, weak).toMatch(/easy to guess/);
    await send("tests are my passion").expect(201);
  });

  it("strangers who guess cannot lock out a browser that was logged in before", async () => {
    const { app } = makeApp();
    const agent = await login(app);
    const at = (who: any, password: string) =>
      who.post("/api/auth/login").send({ email: "a@example.com", password });
    for (let i = 0; i < 20; i++) await at(request(app), "a wrong guess").expect(401);
    await at(request(app), "correct horse").expect(429); // the account is closed for unknown browsers
    await at(agent, "correct horse").expect(200);
    // A made-up mark is worth nothing, and a real one can guess only 20 times as well.
    await at(request(app), "correct horse").set("Cookie", "lognity_device=made-up").expect(429);
    for (let i = 0; i < 20; i++) await at(agent, "a wrong guess").expect(401);
    await at(agent, "correct horse").expect(429);
  });

  it("limits how many live connections one login can hold", async () => {
    const { app } = makeApp();
    const agent = await login(app);
    const cookie = (
      await agent.post("/api/auth/login").send({ email: "a@example.com", password: "correct horse" })
    ).headers["set-cookie"] as unknown as string[];
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/stream`;
    const open = async () => {
      const stop = new AbortController();
      const res = await fetch(url, {
        headers: { cookie: cookie.map((c) => c.split(";")[0]).join("; ") },
        signal: stop.signal,
      });
      return { status: res.status, stop, res }; // an answer that nobody keeps closes its connection
    };
    const tabs = await Promise.all(Array.from({ length: 25 }, open));
    expect(tabs.filter((t) => t.status === 200)).toHaveLength(20);
    expect(tabs.filter((t) => t.status === 429)).toHaveLength(5);
    tabs.forEach((t) => t.stop.abort());
    await expect
      .poll(async () => {
        const t = await open();
        t.stop.abort();
        return t.status;
      })
      .toBe(200); // closed ones are free again
    server.closeAllConnections();
    server.close();
  });

  it("refuses a second account, a short password, and too many attempts", async () => {
    const { app } = makeApp({ loginLimit: 3 });
    await login(app);
    await request(app)
      .post("/api/auth/register")
      .send({ email: "c@example.com", password: "correct horse" })
      .expect(403);
    await request(app)
      .post("/api/auth/register")
      .send({ email: "b@example.com", password: "short" })
      .expect(400);
    await request(app)
      .post("/api/auth/login")
      .send({ email: "a@example.com", password: "correct horse" })
      .expect(429);
  });
});

describe("refunds", () => {
  it("needs a login, a key and valid data", async () => {
    const { app } = makeApp();
    await send(request(app), "key-00001").expect(401);
    const agent = await login(app);
    await agent.post("/api/jobs").send(refund).expect(400);
    for (const bad of [
      { amount_cents: 0 },
      { amount_cents: 1.5 },
      { amount_cents: "5" },
      { order_id: "a b" },
      { currency: "XXX" },
      { user_id: 2 },
      { simulate: "nope" },
      { type: undefined },
      { type: "gift" },
    ])
      await send(agent, "key-00001", { ...refund, ...bad }).expect(400);
    expect(fake.events).toHaveLength(0);
  });
  it("same key returns the same job, different data is a conflict", async () => {
    const { app } = makeApp();
    const agent = await login(app);
    const first = await send(agent, "key-00001").expect(201);
    const again = await send(agent, "key-00001").expect(200);
    expect(again.body.id).toBe(first.body.id);
    await send(agent, "key-00001", { ...refund, amount_cents: 501 }).expect(409);
  });
  it("lets two users use the same key without a collision", async () => {
    const { app } = makeApp();
    const a = await login(app, "a@example.com");
    const b = await login(app, "b@example.com");
    const ja = await send(a, "key-00001").expect(201);
    const jb = await send(b, "key-00001").expect(201);
    expect(ja.body.id).not.toBe(jb.body.id);
  });
  it("searches, filters, sorts and pages", async () => {
    const { app } = makeApp();
    const agent = await login(app);
    for (let i = 1; i <= 30; ++i)
      await send(agent, `key-000${i}`, { ...refund, order_id: `ORD-${i}`, amount_cents: i * 100 }).expect(
        201,
      );
    await copyOnce(pool, engine);
    const get = async (query: string) => (await agent.get(`/api/jobs?${query}`).expect(200)).body;
    expect((await get("")).jobs).toHaveLength(25);
    expect((await get("page=2")).jobs).toHaveLength(5);
    expect((await get("q=ord-17")).jobs.map((j: any) => j.order_id)).toEqual(["ORD-17"]);
    expect((await get("sort=amount_cents&dir=asc")).jobs[0].amount_cents).toBe(100);
    expect((await get("state=DONE,DEAD")).total).toBe(0);
    expect((await get("state=PENDING")).total).toBe(30);
    await agent.get("/api/jobs?sort=password_hash").expect(400);
    await agent.get("/api/jobs?state=NOPE").expect(400);
  });
  it("answers 503 and asks for a retry while the engine is down", async () => {
    const { app } = makeApp();
    const agent = await login(app);
    fake.down = true;
    expect((await send(agent, "key-00001").expect(503)).body.retry).toBe(true);
  });
  it("refuses simulations outside demo mode", async () => {
    const { app } = makeApp({ demoMode: false });
    const agent = await login(app);
    await send(agent, "key-00001", { ...refund, simulate: "lose_reply" }).expect(400);
  });
});

describe("roles", () => {
  it("makes the first user owner and gives others less", async () => {
    const { app } = makeApp({ demoMode: false });
    const admin = await login(app, "admin@example.com");
    const other = await login(app, "other@example.com", "viewer");
    expect((await admin.get("/api/me")).body).toMatchObject({ owner: true, business: { role: "admin" } });
    expect((await other.get("/api/me")).body).toMatchObject({ owner: false, business: { role: "viewer" } });
    await send(other, "key-00001").expect(403);
    await other.post("/api/jobs/job-1/retry").expect(403);
    await other.get("/api/admin/audit").expect(403);
    await other.post("/api/admin/pause").expect(403);

    const { users } = (await admin.get("/api/admin/users").expect(200)).body;
    await admin.put(`/api/admin/users/${users[1].id}/role`).send({ role: "operator" }).expect(200);
    await admin.put(`/api/admin/users/${users[0].id}/role`).send({ role: "viewer" }).expect(400);
    await send(other, "key-00001").expect(201);
    await other.post("/api/jobs/job-1/retry").expect(200);
    await other.post("/api/admin/pause").expect(403);
    await admin.post("/api/admin/pause").expect(200);

    const { entries } = (await admin.get("/api/admin/audit").expect(200)).body;
    expect(entries.map((e: any) => `${e.email} ${e.action} ${e.target}`)).toEqual([
      "admin@example.com engine.pause null",
      "other@example.com job.retry job-1",
      "admin@example.com user.role other@example.com",
    ]);
  });
  it("hides the lab and the simulator outside demo mode, even from an admin", async () => {
    const { app } = makeApp({ demoMode: false });
    const admin = await login(app);
    await admin.post("/api/lab").send({ scenario: "power_cut" }).expect(404);
    await admin
      .put("/api/provider")
      .send({ available: false, latency_ms: 0, fail_percent: 0, delay_percent: 0, drop_percent: 0 })
      .expect(403);
  });
  it("answers every page's request", async () => {
    const { app } = makeApp();
    const agent = await login(app);
    for (const path of ["overview", "status", "system", "events", "ledger", "provider", "lab"])
      await agent.get(`/api/${path}`).expect(200);
    await request(app).get("/api/overview").expect(401);
    await request(app).get("/api/stream").expect(401);
  });
});

describe("event copying", () => {
  it("builds the job from its events", async () => {
    fullStory();
    expect(await copyOnce(pool, engine)).toBe(8);
    const { jobs } = await dump();
    expect(jobs[0]).toMatchObject({
      state: "DONE",
      attempts: 2,
      failures: 1,
      lookups: 1,
      maybe_paid: true,
      payment_id: "pay-1",
      last_error: null,
      last_seq: "8",
    });
  });
  it("follows retry, cancel and unclear answers the way the engine does", async () => {
    const state = async () => (await dump()).jobs.map((j) => j.state);
    for (const id of ["job-1", "job-2", "job-3"])
      fake.add("CREATED", id, {
        key: id,
        payload: { order_id: "ORD-1", amount_cents: 500, currency: "INR", reason: "broken", user_id: 1 },
      });
    fake.add("RUNNING", "job-1", { attempt: 1 });
    fake.add("DEAD", "job-1", { failures: 5, error: "busy", maybe_paid: false });
    fake.add("RUNNING", "job-2", { attempt: 1 });
    fake.add("DEAD", "job-2", { failures: 5, error: "busy", maybe_paid: true });
    fake.add("CANCELLED", "job-3", { by: "ann" });
    await copyOnce(pool, engine);
    expect(await state()).toEqual(["DEAD", "DEAD", "CANCELLED"]);
    fake.add("REQUEUED", "job-1", { by: "ann" });
    fake.add("REQUEUED", "job-2", { by: "ann" });
    await copyOnce(pool, engine);
    expect(await state()).toEqual(["PENDING", "UNKNOWN", "CANCELLED"]);
    expect((await dump()).jobs[0].failures).toBe(0);
  });
  it("rebuilds an identical copy, and refuses while the engine is down", async () => {
    fullStory();
    await copyOnce(pool, engine);
    const before = await dump();
    expect(await rebuildCopy(pool, engine)).toMatchObject({ identical: true, after: { events: 8, jobs: 1 } });
    expect(await dump()).toEqual(before);
    fake.down = true;
    await expect(rebuildCopy(pool, engine)).rejects.toThrow();
    expect(await dump()).toEqual(before);
  });
  it("is safe to repeat, in any page size, and by two copiers at once", async () => {
    fullStory();
    while ((await copyOnce(pool, engine, 2)) > 0);
    const small = await dump();
    await Promise.all([copyOnce(pool, engine), copyOnce(pool, engine)]);
    expect(await dump()).toEqual(small);
  });
  it("gives the same history after the tables are deleted", async () => {
    fullStory();
    await copyOnce(pool, engine);
    const before = await dump();
    await pool.query("TRUNCATE events, jobs");
    await copyOnce(pool, engine);
    expect(await dump()).toEqual(before);
  });
  it("rolls back completely when it fails half-way", async () => {
    fullStory();
    fake.events[4]!.type = "x".repeat(5);
    fake.events[4]!.data.at = "not a number";
    await expect(copyOnce(pool, engine)).rejects.toThrow();
    expect((await dump()).events).toHaveLength(0);
  });
  it("starts over when the engine has a new log", async () => {
    fullStory();
    await copyOnce(pool, engine);
    fake.reset();
    fake.logId = "log-b";
    fake.add("CREATED", "job-1", { key: "z", payload: { ...refund, user_id: 9 } });
    await copyOnce(pool, engine);
    const { jobs, events } = await dump();
    expect(events).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ user_id: "9", state: "PENDING" });
  });
});

describe("killing the engine", () => {
  it("reports down, then recovered", async () => {
    const { app, copier } = makeApp({ killWindowMs: 60_000 });
    await request(app).post("/api/demo/kill").expect(401);
    const agent = await login(app);
    await copier.checkHealth();
    expect((await agent.get("/api/status")).body.engine.up).toBe(true);
    await agent.post("/api/demo/kill").expect(202);
    expect((await agent.get("/api/status")).body.engine.up).toBe(false);
    await agent.post("/api/demo/kill").expect(429);
    fake.down = false;
    fake.bootId = "boot-2";
    await copier.checkHealth();
    expect(copier.status).toMatchObject({ up: true, restartsSeen: 1 });
    expect(copier.status.lastDowntimeMs).toBeGreaterThanOrEqual(0);
  });
  it("does not exist outside demo mode", async () => {
    const { app } = makeApp({ demoMode: false });
    const agent = await login(app);
    await agent.post("/api/demo/kill").expect(404);
    expect(fake.down).toBe(false);
  });
});
