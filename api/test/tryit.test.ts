import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readConfig } from "../src/config.js";
import { engine, fake, login, makeApp, pool, provider, reset, setUp, tearDown } from "./helpers.js";

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);

const own = () => ({ tryIt: { engine, provider } });
// The stand-in engine does not crash by itself. This plays the crash and the restart.
async function crashAndReturn(id: string) {
  fake.bootId = "boot-2";
  await expect.poll(() => fake.events.length).toBe(1);
  fake.add("DONE", "job-1", { payment_id: "pay-x" });
  fake.ledger = [{ payment_id: "pay-x", key: "k", calls: 1 }];
  return id;
}

describe("the public demo", () => {
  it("is not there unless it has an engine of its own", async () => {
    const { app } = makeApp({ demoMode: true });
    expect((await request(app).get("/api/try").expect(200)).body).toEqual({ live: false });
    await request(app).post("/api/try").expect(404);
    expect(fake.events).toHaveLength(0);
  });

  it("lets a stranger start one fixed test, also from another site, and reads nothing they send", async () => {
    const { app } = makeApp({ demoMode: false }, own());
    const res = await request(app)
      .post("/api/try")
      .set({ "Sec-Fetch-Site": "cross-site", Origin: "https://lognity.vercel.app" })
      .send({ scenario: "disk_full", amount_cents: 5, key: "mine" })
      .expect(202);
    expect(res.headers["access-control-allow-origin"]).toBe("*");
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
    await expect.poll(() => fake.events.length).toBe(1);
    expect(fake.events[0]!.data.payload).toMatchObject({ amount_cents: 49900, user_id: 0, platform_id: 0 });
    // One at a time, because there is one engine to kill.
    expect((await request(app).post("/api/try").expect(409)).body.error).toMatch(/somebody else/);
    await request(app).get("/api/try/not-a-run").expect(404);
    fake.bootId = "boot-2";
    fake.add("DONE", "job-1", { payment_id: "pay-x" });
    await expect
      .poll(async () => (await request(app).get(`/api/try/${res.body.run.id}`)).body.run.finished, {
        timeout: 15_000,
      })
      .toBe(true);
  });

  it("really kills the unprotected program, which then pays a second time", async () => {
    // The stand-in keeps its boot id until the first step is over.
    const { app } = makeApp({ demoMode: false }, own());
    const { body } = await request(app).post("/api/try").expect(202);
    await expect.poll(() => fake.events.length).toBe(1);
    await crashAndReturn(body.run.id);
    const run = async () => (await request(app).get(`/api/try/${body.run.id}`)).body.run;
    await expect.poll(async () => (await run()).finished, { timeout: 15_000 }).toBe(true);
    const done = await run();
    expect(done.careless).toHaveLength(2);
    expect(done.ledger).toEqual(["pay-x"]);
    expect(done.passed).toBe(true);
    expect(JSON.stringify(done)).not.toMatch(/b0u0|lab-/); // no keys and no texts from inside
  }, 20_000);

  it("stops a visitor who asks too often, and everybody after a day's worth", async () => {
    const few = makeApp({ demoMode: false, tryLimits: { perVisitor: 1 } }, own()).app;
    await request(few).post("/api/try").expect(202);
    await request(few).post("/api/try").expect(429);
    const day = makeApp({ demoMode: false, tryLimits: { perDay: 0 } }, own()).app;
    await request(day).post("/api/try").expect(429);
  });

  it("opens nothing else: the real engine's crash buttons stay shut", async () => {
    const { app } = makeApp({ demoMode: false }, own());
    const agent = await login(app);
    await agent.post("/api/demo/kill").expect(404);
    await agent.post("/api/lab").send({ scenario: "compare" }).expect(404);
    await request(app).get("/api/lab").expect(401);
    await request(app).get("/api/jobs").expect(401);
    const other = await request(app).get("/api/setup");
    expect(other.headers["access-control-allow-origin"]).toBeUndefined();
    expect((await pool.query("SELECT 1 FROM audit_log WHERE action LIKE 'lab%'")).rowCount).toBe(0);
  });

  it("refuses to start with the real engine as the one that strangers may kill", () => {
    const env = { LOGNITY_DEMO: "1", ENGINE_URL: "http://engine:7001", PROVIDER_URL: "http://provider:7002" };
    expect(() =>
      readConfig({
        ...env,
        TRY_ENGINE_URL: "http://engine:7001/",
        TRY_PROVIDER_URL: "http://try-provider:7002",
      }),
    ).toThrow(/of their own/);
    expect(() =>
      readConfig({
        ...env,
        TRY_ENGINE_URL: "http://try-engine:7001",
        TRY_PROVIDER_URL: "http://provider:7002",
      }),
    ).toThrow(/of their own/);
    expect(() => readConfig({ ...env, TRY_ENGINE_URL: "http://try-engine:7001" })).toThrow(/both/);
    expect(
      readConfig({
        ...env,
        TRY_ENGINE_URL: "http://try-engine:7001",
        TRY_PROVIDER_URL: "http://try-provider:7002",
      }).tryIt,
    ).toBeTruthy();
    expect(readConfig(env).tryIt).toBeNull();
  });
});
