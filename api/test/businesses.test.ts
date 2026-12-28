// What a business and its app can do. That they cannot reach each other is in walls.test.ts.
import { createHmac } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { copyOnce, rebuildCopy } from "../src/copier.js";
import { openapi } from "../src/openapi.js";
import { ownerLink } from "../src/owner-link.js";
import { isPublicAddress, post, publicOnly, urlProblem, WebhookSender } from "../src/webhooks.js";
import { engine, fake, login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

// A name that looks public and leads to this computer.
vi.mock("node:dns", async (original) => {
  const dns = await original<typeof import("node:dns")>();
  const lookup = (host: string, options: any, done: any) =>
    host === "trick.example"
      ? done(null, [{ address: "127.0.0.1", family: 4 }])
      : (dns.lookup as any)(host, options, done);
  return { ...dns, lookup };
});

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);

const webDir = mkdtempSync(path.join(tmpdir(), "lognity-"));
writeFileSync(path.join(webDir, "index.html"), "<p>page</p>");
const order = { order_id: "ORD-1", amount_cents: 500, currency: "INR" };
// The home business, or a new one. The first account is an admin of both.
async function connect(app: any, admin: any, name = "Shop", more = {}) {
  const taken = (
    await pool.query("SELECT 1 FROM businesses b JOIN api_keys k ON k.business_id = b.id WHERE b.home")
  ).rowCount;
  const id: number = taken ? (await admin.post("/api/businesses").send({ name }).expect(201)).body.id : 1;
  const manage = (method: "get" | "post" | "put" | "delete", path: string) =>
    admin[method](`/api/business${path}`).set("Lognity-Business", String(id));
  await manage("put", "")
    .send({ name, ...more })
    .expect(200);
  const { key } = (await manage("post", "/keys").send({ name: "Key", can_write: true }).expect(201)).body;
  const as = (method: "get" | "post", path: string, k = key) =>
    request(app)[method](`/v1${path}`).set("Authorization", `Bearer ${k}`);
  const send = (key: string, data: object = {}) =>
    as("post", "/refunds")
      .set("Idempotency-Key", key)
      .send({ ...order, ...data });
  return { id, key: key as string, as, send, manage };
}

describe("accounts", () => {
  it("needs an invitation after the first account, which works once", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/setup")).body.needsFirstAccount).toBe(true);
    const admin = await login(app);
    expect((await request(app).get("/api/setup")).body.needsFirstAccount).toBe(false);
    const { url } = (await admin.post("/api/admin/invites").send({ role: "viewer" }).expect(201)).body;
    const invite = url.split("#")[1];
    expect((await request(app).get(`/api/invites/${invite}`).expect(200)).body).toMatchObject({
      role: "viewer",
      business: "My business",
    });
    const join = (email: string) =>
      request(app).post("/api/auth/register").send({ email, password: "correct horse", invite });
    await join("b@example.com").expect(201);
    await join("c@example.com").expect(404);
    expect((await pool.query("SELECT role FROM members ORDER BY user_id")).rows.map((r) => r.role)).toEqual([
      "admin",
      "viewer",
    ]);
  });
  it("gives a public server only to somebody who knows the setup code", async () => {
    const { app } = makeApp({ setupCode: "the-code-from-setup" });
    const register = (more: object) =>
      request(app)
        .post("/api/auth/register")
        .send({ email: "a@example.com", password: "correct horse", ...more });
    for (const wrong of [{}, { setup_code: "" }, { setup_code: "the-code-from-setuq" }])
      expect((await register(wrong).expect(403)).body.code).toBe("setup_code_needed");
    expect((await pool.query("SELECT 1 FROM users")).rowCount).toBe(0);
    await register({ setup_code: "the-code-from-setup" }).expect(201);
    await register({ email: "b@example.com", setup_code: "the-code-from-setup" }).expect(403); // it is of no use a second time
  });

  it("lets the owner back in with a link that works once, for an hour, and for nobody else", async () => {
    expect(await ownerLink(pool, "https://refunds.example")).toBeNull(); // nobody has an account yet
    const { app } = makeApp();
    const old = await login(app);
    await login(app, "b@example.com", "admin");
    const first = (await ownerLink(pool, "https://refunds.example"))!;
    const { email, url } = (await ownerLink(pool, "https://refunds.example"))!;
    expect(email).toBe("a@example.com");
    expect(url).toMatch(/^https:\/\/refunds\.example\/reset#[A-Za-z0-9_-]{43}$/);
    const token = url.split("#")[1]!;
    const save = (token: string, password = "a brand new one") =>
      request(app).post("/api/auth/reset").send({ token, password });
    await save(first.url.split("#")[1]!).expect(404); // a newer link replaces it
    expect((await pool.query("SELECT 1 FROM invites WHERE token_hash = $1", [token])).rowCount).toBe(0); // only its hash is stored
    expect(
      Number((await pool.query("SELECT extract(epoch FROM expires_at - now()) AS s FROM invites")).rows[0].s),
    ).toBeLessThanOrEqual(3600);

    await pool.query("UPDATE invites SET expires_at = now() - interval '1 second'");
    await save(token).expect(404);
    await pool.query("UPDATE invites SET expires_at = now() + interval '1 minute'");
    await save(token, "password123").expect(400); // an easy one is refused, and the link still works
    await save(token).expect(200);
    await save(token).expect(404); // used up
    await old.get("/api/me").expect(401); // whoever was logged in before is out
    const log = (who: string, password: string) =>
      request(app).post("/api/auth/login").send({ email: who, password });
    await log("a@example.com", "correct horse").expect(401);
    await log("a@example.com", "a brand new one").expect(200);
    await log("b@example.com", "correct horse").expect(200); // the other account did not change
    expect(
      (await pool.query("SELECT email, action, target FROM audit_log WHERE action = 'user.reset'")).rows[0],
    ).toEqual({ email: "command on the server", action: "user.reset", target: "a@example.com" });
  });

  it("makes only one admin when many register at the same moment", async () => {
    const { app } = makeApp();
    const all = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request(app)
          .post("/api/auth/register")
          .send({ email: `u${i}@example.com`, password: "correct horse" }),
      ),
    );
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
  });
  it("changes a password and ends the other sessions", async () => {
    const { app } = makeApp();
    const here = await login(app);
    const there = request.agent(app);
    await there
      .post("/api/auth/login")
      .send({ email: "a@example.com", password: "correct horse" })
      .expect(200);
    await here.post("/api/auth/password").send({ current: "wrong", next: "another horse" }).expect(403);
    await here
      .post("/api/auth/password")
      .send({ current: "correct horse", next: "another horse" })
      .expect(200);
    await here.get("/api/me").expect(200);
    await there.get("/api/me").expect(401);
  });
  it("resets a password with a link from an admin, and removes people", async () => {
    const { app } = makeApp();
    const admin = await login(app);
    const user = await login(app, "b@example.com");
    const { url } = (await admin.post("/api/admin/users/2/reset").expect(201)).body;
    const body = { token: url.split("#")[1], password: "brand new horse" };
    await request(app)
      .post("/api/auth/register")
      .send({ email: "x@example.com", password: "correct horse", invite: body.token })
      .expect(404);
    await request(app).post("/api/auth/reset").send(body).expect(200);
    await request(app).post("/api/auth/reset").send(body).expect(404);
    await user.get("/api/me").expect(401);
    await admin.delete("/api/admin/users/1").expect(400);
    await admin.delete("/api/admin/users/2").expect(200);
  });
  it("limits guesses for one account", async () => {
    const { app } = makeApp();
    await login(app);
    const guess = () =>
      request(app).post("/api/auth/login").send({ email: "a@example.com", password: "wrong wrong" });
    for (let i = 0; i < 20; ++i) await guess().expect(401);
    await guess().expect(429);
  }, 20_000);
  it("refuses changes that come from another site, and zero characters", async () => {
    const { app } = makeApp();
    const admin = await login(app);
    await admin.post("/api/admin/pause").set("Sec-Fetch-Site", "same-site").expect(403);
    await admin.post("/api/admin/pause").set("Sec-Fetch-Site", "same-origin").expect(200);
    await admin.get("/api/jobs?q=%00").expect(400);
    await admin.post("/api/businesses").send({ name: "a\u0000b" }).expect(400);
    await admin
      .post("/api/businesses")
      .send({ name: [{ "a\u0000b": 1 }] })
      .expect(400, /zero character/);
  });
  it("refuses a request that is nested thousands of levels deep", async () => {
    const { app } = makeApp();
    const nested = (levels: number) =>
      request(app)
        .post("/api/auth/login")
        .type("json")
        .send("[".repeat(levels) + "]".repeat(levels));
    await nested(8000).expect(400, /nested too deeply/);
    await nested(21).expect(400, /nested too deeply/);
    expect((await nested(20).expect(400)).text).not.toMatch(/nested/); // refused only for what it says
  });
  it("keeps the audit log as it was written", async () => {
    const { app } = makeApp();
    await (await login(app)).post("/api/admin/pause").expect(200);
    await expect(pool.query("DELETE FROM audit_log")).rejects.toThrow(/cannot be changed/);
    await expect(pool.query("UPDATE audit_log SET email = 'x'")).rejects.toThrow(/cannot be changed/);
  });
});

describe("the API for connected apps", () => {
  it("accepts a refund once per key and shows it in a stable shape", async () => {
    const { app } = makeApp();
    const shop = await connect(app, await login(app));
    const first = await shop.send("order-0001", { payment_reference: "pi_1" }).expect(201);
    expect(first.body).toMatchObject({
      status: "processing",
      idempotency_key: "order-0001",
      payment_reference: "pi_1",
      amount_cents: 500,
    });
    expect((await shop.send("order-0001", { payment_reference: "pi_1" }).expect(200)).body.id).toBe(
      first.body.id,
    );
    expect((await shop.send("order-0001", { amount_cents: 501 }).expect(409)).body.code).toBe("key_reused");
    expect((await shop.as("get", `/refunds/${first.body.id}`).expect(200)).body.id).toBe(first.body.id);
    await copyOnce(pool, engine);
    const list = (await shop.as("get", "/refunds?order_id=ORD-1&status=processing").expect(200)).body;
    expect(list).toMatchObject({ has_more: false, refunds: [{ id: first.body.id, status: "processing" }] });
  });
  it("keeps businesses apart", async () => {
    const { app } = makeApp();
    const admin = await login(app);
    const [a, b] = [await connect(app, admin, "A"), await connect(app, admin, "B")];
    const mine = (await a.send("order-0001").expect(201)).body;
    await copyOnce(pool, engine);
    expect((await b.send("order-0001").expect(201)).body.id).not.toBe(mine.id);
    await b.as("get", `/refunds/${mine.id}`).expect(404);
    await b.as("post", `/refunds/${mine.id}/cancel`).expect(404);
    expect((await b.as("get", "/refunds").expect(200)).body.refunds).toHaveLength(0);
    // A refund from the dashboard belongs to the business that was open.
    await admin
      .post("/api/jobs")
      .set("Lognity-Business", String(a.id))
      .set("Idempotency-Key", "dash-0001")
      .send({ type: "refund", ...order })
      .expect(201);
    await a.as("get", "/refunds/job-3").expect(200);
    await b.as("get", "/refunds/job-3").expect(404);
  });
  it("refuses wrong, revoked, read-only and disabled keys", async () => {
    const { app } = makeApp();
    const admin = await login(app);
    const shop = await connect(app, admin);
    await request(app).get("/v1/me").expect(401);
    await shop.as("get", "/me", "lgn_" + "x".repeat(43)).expect(401);
    const reader = (await shop.manage("post", "/keys").send({ name: "read", can_write: false }).expect(201))
      .body;
    await shop.as("get", "/me", reader.key).expect(200);
    await shop
      .as("post", "/refunds", reader.key)
      .set("Idempotency-Key", "order-0001")
      .send(order)
      .expect(403);
    await shop.manage("delete", `/keys/${reader.id}`).expect(200);
    await shop.as("get", "/me", reader.key).expect(401);
    await shop.manage("post", "/disable").expect(200);
    await shop.as("get", "/me").expect(401);
    const stored = JSON.stringify((await pool.query("SELECT k::text FROM api_keys k")).rows);
    expect(stored).not.toContain(shop.key);
  });
  it("lets only admins manage a business, and only the owner add one", async () => {
    const { app } = makeApp();
    await login(app);
    const operator = await login(app, "b@example.com");
    await operator.get("/api/business").expect(403);
    await operator.post("/api/business/keys").send({ name: "Mine", can_write: true }).expect(403);
    const second = await login(app, "c@example.com", "admin");
    await second.get("/api/business").expect(200);
    await second.post("/api/businesses").send({ name: "Mine" }).expect(403);
  });
  it("holds the daily limit when many requests arrive together", async () => {
    const { app } = makeApp();
    const shop = await connect(app, await login(app), "Shop", { daily_limit_cents: 1500 });
    const all = await Promise.all(
      Array.from({ length: 10 }, (_, i) => shop.send(`order-000${i}`, { order_id: `O-${i}` })),
    );
    expect(all.filter((r) => r.status === 201)).toHaveLength(3);
    expect(all.filter((r) => r.body.code === "daily_limit")).toHaveLength(7);
    expect(fake.events).toHaveLength(3);
  });
  it("never refunds more than the order cost, and a cancelled refund frees its share", async () => {
    const { app } = makeApp();
    const shop = await connect(app, await login(app));
    const { id } = (await shop.send("order-0001", { order_total_cents: 800 }).expect(201)).body;
    expect((await shop.send("order-0002", { order_total_cents: 800 }).expect(422)).body.code).toBe(
      "over_order_total",
    );
    fake.add("CANCELLED", id, { by: "x" });
    await copyOnce(pool, engine);
    await shop.send("order-0002", { order_total_cents: 800 }).expect(201);
  });
  it("cannot be tricked past the limit by changing an unanswered request", async () => {
    const { app } = makeApp();
    const shop = await connect(app, await login(app), "Shop", { daily_limit_cents: 1000 });
    fake.down = true;
    expect((await shop.send("order-0001").expect(503)).body.code).toBe("try_again");
    fake.down = false;
    await shop.send("order-0001", { amount_cents: 900_000 }).expect(409);
    await shop.send("order-0001").expect(201);
  });
  it("describes every route it has", async () => {
    const { app } = makeApp();
    const spec = (await request(app).get("/v1/openapi.json").expect(200)).body;
    const shop = await connect(app, await login(app));
    for (const [path, methods] of Object.entries<any>(openapi("x").paths))
      for (const method of Object.keys(methods))
        expect(
          (await shop.as(method as "get", path.replace("{id}", "job-999")).send({})).body.error ?? "",
          `${method} ${path}`,
        ).not.toContain("nothing at this address");
    expect(Object.keys(spec.paths)).toHaveLength(10);
  });
});

describe("refund links", () => {
  const make = async (options = {}) => {
    const { app } = makeApp({ webDir });
    const shop = await connect(app, await login(app), "Shop", {
      allowed_origins: ["https://shop.example"],
      ...options,
    });
    const { url } = (await shop.as("post", "/refund_links").send(order).expect(201)).body;
    return { app, shop, token: url.split("/r/")[1] as string };
  };
  it("pays once, however often the customer presses", async () => {
    const { app, token } = await make();
    expect((await request(app).get(`/api/links/${token}`).expect(200)).body).toMatchObject({
      platform: "Shop",
      amount_cents: 500,
      claimed: false,
      refund: null,
    });
    const all = await Promise.all(
      ["Damaged", "Too late", "Damaged"].map((reason) =>
        request(app).post(`/api/links/${token}/claim`).send({ reason }),
      ),
    );
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(fake.events).toHaveLength(1);
    expect((await request(app).get(`/api/links/${token}`)).body.refund.status).toBe("processing");
  });
  it("survives an engine that is down, and refuses other amounts and expired links", async () => {
    const { app, token } = await make();
    fake.down = true;
    await request(app).post(`/api/links/${token}/claim`).send({}).expect(503);
    fake.down = false;
    await request(app).post(`/api/links/${token}/claim`).send({ amount_cents: 9 }).expect(400);
    await request(app).post(`/api/links/${token}/claim`).send({}).expect(200);
    const second = await make0(app);
    await pool.query(
      "UPDATE refund_links SET expires_at = now() - interval '1 minute' WHERE claimed_at IS NULL",
    );
    await request(app).post(`/api/links/${second}/claim`).send({}).expect(410);
    await request(app).get("/api/links/nope").expect(404);
  });
  const make0 = async (app: any) => {
    const agent = request.agent(app);
    await agent.post("/api/auth/login").send({ email: "a@example.com", password: "correct horse" });
    return (
      await agent
        .post("/api/business/links")
        .send({ ...order, order_id: "ORD-2" })
        .expect(201)
    ).body.url.split("/r/")[1];
  };
  it("may be framed only by the business's own sites", async () => {
    const { app, token } = await make();
    const page = await request(app).get(`/r/${token}`);
    expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'self' https://shop.example;");
    expect(page.headers["x-frame-options"]).toBeUndefined();
    const other = await request(app).get("/api/healthz");
    expect(other.headers["content-security-policy"]).toContain("frame-ancestors 'self'");
  });
});

describe("webhooks", () => {
  let server: Server;
  let got: { body: string; signature: string }[];
  let answer: number;
  let url: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        got.push({ body, signature: String(req.headers["lognity-signature"]) });
        res.writeHead(answer, answer === 302 ? { location: "http://127.0.0.1:1/" } : {}).end();
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  });
  afterAll(() => void server.close());
  beforeEach(() => {
    got = [];
    answer = 200;
  });
  const deliver = async (allowLocal = true) => {
    const sender = new WebhookSender(pool, "m".repeat(32), allowLocal);
    await sender.sendDue();
    await sender.idle();
  };
  const states = async () =>
    (await pool.query("SELECT type, state, attempts, last_error FROM webhook_deliveries ORDER BY id")).rows;
  const connected = async () => {
    const { app } = makeApp();
    const admin = await login(app);
    const shop = await connect(app, admin);
    const hook = (await shop.manage("post", "/webhooks").send({ url }).expect(201)).body;
    const { id } = (await shop.send("order-0001").expect(201)).body;
    return { app, admin, shop, hook, id };
  };

  it("sends signed messages once, and a rebuild does not repeat them", async () => {
    const { hook, id } = await connected();
    fake.add("DONE", id, { payment_id: "pay-1" });
    await copyOnce(pool, engine);
    await deliver();
    const bodies = got.map((g) => JSON.parse(g.body)).sort((a, b) => a.sequence - b.sequence);
    expect(bodies.map((b) => b.type)).toEqual(["job.created", "job.done"]);
    expect(bodies[1].data.job).toMatchObject({ id, type: "refund", status: "done", result_id: "pay-1" });
    for (const g of got) {
      const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(g.signature)!;
      expect(createHmac("sha256", hook.secret).update(`${t}.${g.body}`).digest("hex")).toBe(v1);
    }
    await rebuildCopy(pool, engine);
    await deliver();
    expect(got).toHaveLength(2);
  });
  it("tries again after a failure, and can be sent again by hand", async () => {
    const { admin, shop } = await connected();
    await copyOnce(pool, engine);
    answer = 302; // redirects are not followed
    await deliver();
    expect(await states()).toMatchObject([
      { state: "waiting", attempts: 1, last_error: "answered HTTP 302" },
    ]);
    await deliver(); // not due yet
    expect(got).toHaveLength(1);
    answer = 200;
    await pool.query("UPDATE webhook_deliveries SET next_at = now()");
    await deliver();
    expect(await states()).toMatchObject([{ state: "delivered", attempts: 2, last_error: null }]);
    await shop.manage("post", "/deliveries/1/resend").expect(202);
    await deliver();
    expect(got).toHaveLength(3);
  });
  it("gives up after the last wait", async () => {
    await connected();
    await copyOnce(pool, engine);
    answer = 500;
    for (let i = 0; i < 9; ++i) {
      await pool.query("UPDATE webhook_deliveries SET next_at = now()");
      await deliver();
    }
    expect(await states()).toMatchObject([{ state: "failed", attempts: 9 }]);
  });
  it("two senders never send the same message", async () => {
    await connected();
    await copyOnce(pool, engine);
    await Promise.all([deliver(), deliver(), deliver()]);
    expect(got).toHaveLength(1);
  });
  it("cannot be tricked by a name that changes its address", async () => {
    // The trick: answer the check with a public address, then the connection with a private one.
    const answers = [["1.1.1.1"], ["127.0.0.1"], ["1.1.1.1", "10.0.0.5"], []];
    let asked = 0;
    const lookup = publicOnly(((_h: string, _o: any, done: any) =>
      done(
        null,
        answers[asked++]!.map((address) => ({ address, family: 4 })),
      )) as any);
    const go = (all: boolean) =>
      new Promise<any>((r) =>
        lookup("shop.example", { all } as any, ((err: any, a: any) => r(err ? err.message : a)) as any),
      );
    expect(await go(false)).toBe("1.1.1.1"); // the connection gets the address that was checked
    expect(asked).toBe(1); // so there is no second question to answer differently
    for (const _ of [1, 2, 3]) expect(await go(true)).toBe("the address is not on the public internet");
  });
  it("does not reach into the private network", async () => {
    await connected();
    await copyOnce(pool, engine);
    await deliver(false);
    expect(got).toHaveLength(0);
    await pool.query("UPDATE webhook_endpoints SET url = 'https://trick.example/'");
    await pool.query("UPDATE webhook_deliveries SET next_at = now()");
    await deliver(false);
    expect((await states())[0]).toMatchObject({
      state: "waiting",
      last_error: "the address is not on the public internet",
    });
    let calls = 0;
    server.once("connection", () => ++calls);
    await expect(post(`https://trick.example:${new URL(url).port}/`, "{}", {}, false)).rejects.toThrow(
      "not on the public internet",
    );
    expect(calls).toBe(0);
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "169.254.169.254",
      "192.168.1.1",
      "172.20.0.1",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::ffff:127.0.0.1",
      "fd00::1",
      "fe80::1",
    ])
      expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ["1.1.1.1", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
    for (const bad of [
      "http://shop.example",
      "https://127.0.0.1/",
      "https://2130706433/",
      "https://[::1]/",
      "https://[::ffff:10.0.0.1]/",
      "https://localhost/",
      "https://u:p@shop.example/",
      "ftp://shop.example",
      "nonsense",
    ])
      expect(urlProblem(bad, false), bad).not.toBeNull();
    for (const name of [
      "https://postgres:5432/",
      "https://engine/",
      "https://localhost./",
      "https://box.internal./",
    ])
      expect(urlProblem(name, false), name).not.toBeNull();
    expect(urlProblem("https://shop.example/hook", false)).toBeNull();
    expect(urlProblem("https://[2606:4700::1111]/hook", false)).toBeNull();
  });
});
