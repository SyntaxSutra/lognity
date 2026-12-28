// Can one business reach another? This test asks the app which routes it has, so
// a new route is attacked too. Business A is full of the word SECRET. Business B
// tries every route with its own login and key, and must neither read that word
// nor change anything that belongs to A.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { copyOnce, rebuildCopy } from "../src/copier.js";
import { engine, fake, login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);

type Method = "get" | "post" | "put" | "delete";
interface Route {
  method: Method;
  path: string;
}
function routesOf(router: any, prefix = ""): Route[] {
  return router.stack.flatMap((layer: any) => {
    if (layer.route)
      return Object.keys(layer.route.methods).map((method) => ({ method, path: prefix + layer.route.path }));
    return layer.handle?.stack ? routesOf(layer.handle, "/v1") : [];
  });
}
const name = (r: Route) => `${r.method} ${r.path}`;

// Everything that is not in one of these lists must need a member of the business.
const OPEN = [
  // no login: says nothing about a business, or needs a secret link
  "get /api/try", // the public demo: it knows no business and has an engine of its own
  "get /api/healthz",
  "get /api/health",
  "get /api/setup",
  "get /v1/openapi.json",
  "get /api/invites/:token",
  "post /api/auth/register",
  "post /api/auth/login",
  "post /api/auth/second",
  "post /api/auth/forgot",
  "post /api/auth/logout",
  "post /api/auth/reset",
  "get /api/links/:token",
  "post /api/links/:token/claim",
  "get /r/:token",
  "post /api/auth/with/:provider/start",
  "get /api/auth/with/:provider/callback",
];
const PERSON = [
  "get /api/me",
  "get /api/stream",
  "post /api/auth/password",
  "post /api/auth/accept",
  "post /api/auth/second/start",
  "post /api/auth/second/confirm",
  "post /api/auth/second/codes",
  "post /api/auth/second/off",
  "post /api/auth/with/:provider/connect",
  "delete /api/auth/with/:provider",
];
const OWNER = [
  "get /api/system",
  "put /api/provider",
  "post /api/admin/pause",
  "post /api/admin/resume",
  "put /api/admin/settings",
  "post /api/admin/rebuild",
  "post /api/demo/kill",
  "post /api/businesses",
];

const MARK = /SECRET|secret@|secret-viewer|secret\.example/; // "secret" alone is also the name of a field
const order = { order_id: "ORD-1", amount_cents: 500, currency: "INR" };
const job = { type: "refund", ...order };
const BODIES: Record<string, object> = {
  "post /api/jobs": job,
  "post /v1/jobs": job,
  "post /v1/refunds": order,
  "post /v1/refund_links": order,
  "post /api/business/links": order,
  "post /api/lab": { scenario: "nope" },
  "post /api/businesses": { name: "Mine" },
  "put /api/business": { name: "Bravo" },
  "post /api/business/keys": { name: "mine", can_write: true },
  "post /api/business/webhooks": { url: "inbox:test" },
  "post /api/admin/invites": { role: "admin" },
  "put /api/admin/users/:id/role": { role: "viewer" },
  "put /api/provider": {
    available: false,
    latency_ms: 0,
    fail_percent: 0,
    delay_percent: 0,
    drop_percent: 0,
  },
  "put /api/admin/settings": { max_failures: 1, workers: 1, backoff_base_ms: 1, backoff_cap_ms: 1 },
};

const DAYS = "2000-01-01T00:00:00Z,2100-01-01T00:00:00Z";
async function world() {
  const { app } = makeApp();
  const owner = await login(app, "owner@example.com");
  const make = async (title: string) => {
    const id: number = (await owner.post("/api/businesses").send({ name: title }).expect(201)).body.id;
    const admin = await login(app, `${title.toLowerCase()}@example.com`, "admin", id);
    const { key } = (
      await admin
        .post("/api/business/keys")
        .send({ name: `${title} key`, can_write: true })
        .expect(201)
    ).body;
    return { id, admin, key: key as string };
  };
  const a = await make("SECRET");
  const b = await make("Bravo");

  // Something of every kind in A.
  const jobs: string[] = [];
  for (const [i, end] of ["DONE", "DEAD", "PENDING", "RECOVERED"].entries()) {
    const by =
      i % 2
        ? a.admin.post("/api/jobs")
        : request(app).post("/v1/jobs").set("Authorization", `Bearer ${a.key}`);
    const { id } = (
      await by
        .set("Idempotency-Key", `secret-000${i}`)
        .send({ ...job, order_id: `SECRET-${i}`, note: "SECRET" })
        .expect(201)
    ).body;
    jobs.push(id);
    if (end !== "PENDING")
      fake.add(end, id, { at: Date.now(), payment_id: "SECRET-pay", error: "SECRET", maybe_paid: false });
  }
  fake.ledger = jobs.map((job_id, i) => ({
    job_id,
    key: fake.events.find((e) => e.job_id === job_id)!.data.key,
    payment_id: `SECRET-${i}`,
    calls: 1,
  }));
  const hook = (
    await a.admin.post("/api/business/webhooks").send({ url: "https://secret.example/SECRET" }).expect(201)
  ).body.id;
  await a.admin.post(`/api/business/webhooks/${hook}/test`).expect(202);
  await a.admin
    .post("/api/business/links")
    .send({ ...order, order_id: "SECRET-L" })
    .expect(201);
  const viewer = await login(app, "secret-viewer@example.com", "viewer", a.id);
  await a.admin.post("/api/admin/invites").send({ role: "viewer" }).expect(201);
  await a.admin.post("/api/lab").send({ scenario: "plain" }).expect(202);
  const run = async () => (await a.admin.get("/api/lab")).body.run;
  while (!(await run()).jobId) await new Promise((r) => setTimeout(r, 5));
  jobs.push((await run()).jobId);
  fake.add("DONE", jobs.at(-1)!, { at: Date.now(), payment_id: "SECRET-lab" });
  while (!(await run()).finished) await new Promise((r) => setTimeout(r, 5));
  await copyOnce(pool, engine);

  const ids: Record<string, () => Promise<string>> = {
    "/with/:provider": async () => "google",
    "/jobs/:id": async () => jobs[1]!,
    "/refunds/:id": async () => jobs[1]!,
    "/users/:id": async () =>
      String((await pool.query("SELECT id FROM users WHERE email = 'secret-viewer@example.com'")).rows[0].id),
    "/keys/:key": async () =>
      String((await pool.query("SELECT id FROM api_keys WHERE business_id = $1", [a.id])).rows[0].id),
    "/webhooks/:hook": async () => String(hook),
    "/deliveries/:delivery": async () =>
      String((await pool.query("SELECT id FROM webhook_deliveries")).rows[0].id),
  };
  const fill = async (path: string) => {
    for (const [part, id] of Object.entries(ids))
      if (path.includes(part)) path = path.replace(/:\w+/, await id());
    expect(path, "the test does not know an ID for this route").not.toContain(":");
    return path;
  };
  const owned = async () => {
    const of = async (sql: string) => (await pool.query(sql, [a.id])).rows;
    return {
      business: await of("SELECT * FROM businesses WHERE id = $1"),
      members: await of("SELECT * FROM members WHERE business_id = $1 ORDER BY user_id"),
      keys: await of("SELECT * FROM api_keys WHERE business_id = $1 ORDER BY id"),
      hooks: await of("SELECT * FROM webhook_endpoints WHERE business_id = $1 ORDER BY id"),
      messages: await of(
        "SELECT d.* FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE e.business_id = $1 ORDER BY d.id",
      ),
      links: await of("SELECT * FROM refund_links WHERE business_id = $1 ORDER BY id"),
      limits: await of("SELECT * FROM reservations WHERE business_id = $1 ORDER BY key"),
      invites: await of(
        "SELECT * FROM invites WHERE business_id = $1 OR user_id IN (SELECT user_id FROM members WHERE business_id = $1)",
      ),
      audit: await of("SELECT * FROM audit_log WHERE business_id = $1 ORDER BY id"),
      jobs: await of("SELECT * FROM jobs WHERE business_id = $1 ORDER BY id"),
    };
  };
  fake.touched = [];
  return {
    app,
    owner,
    a,
    b,
    viewer,
    jobs,
    fill,
    owned,
    routes: routesOf(app.router).filter((r) => /^\/(api|v1|r)\//.test(r.path)),
  };
}
type World = Awaited<ReturnType<typeof world>>;

function send(w: World, r: Route, path: string, who: any, headers: Record<string, string> = {}) {
  const v1 = r.path.startsWith("/v1");
  const call = (v1 ? request(w.app) : who)[r.method](path).set("Idempotency-Key", "attack-0001").set(headers);
  if (v1 && who) call.set("Authorization", `Bearer ${who}`);
  return r.method === "get" ? call : call.send(BODIES[name(r)] ?? {});
}
const closed = (w: World) => w.routes.filter((r) => ![...OPEN, ...PERSON].includes(name(r)));
const forMembers = (w: World) =>
  closed(w).filter((r) => r.path.startsWith("/api") && !OWNER.includes(name(r)));

describe("the wall between businesses", () => {
  it("knows every route, and its lists name only routes that exist", async () => {
    const all = (await world()).routes.map(name);
    expect(all.length).toBeGreaterThan(50);
    expect([...OPEN, ...PERSON, ...OWNER, ...Object.keys(BODIES)].filter((r) => !all.includes(r))).toEqual(
      [],
    );
  });

  it("asks for a login or a key everywhere else", async () => {
    const w = await world();
    for (const r of [...closed(w), ...w.routes.filter((x) => PERSON.includes(name(x)))])
      expect(
        (await send(w, r, await w.fill(r.path), r.path.startsWith("/v1") ? null : request(w.app))).status,
        name(r),
      ).toBe(401);
  });

  it("shows B nothing of A, and lets B change nothing of A", async () => {
    const w = await world();
    const before = await w.owned();
    for (const r of closed(w)) {
      const path = await w.fill(r.path);
      const res = await send(w, r, path, r.path.startsWith("/v1") ? w.b.key : w.b.admin);
      const text = JSON.stringify(res.body) + res.text;
      expect(text, name(r)).not.toMatch(MARK);
      for (const id of w.jobs) expect(text, name(r)).not.toContain(`"${id}"`);
      expect(res.status, name(r)).not.toBe(401);
      expect(res.status, name(r)).toBeLessThan(500);
      if (path !== r.path) expect(res.status, name(r)).toBe(404);
      expect(await w.owned(), name(r)).toEqual(before);
      await pool.query("UPDATE businesses SET disabled_at = NULL WHERE id = $1", [w.b.id]); // one of the routes switches B off
    }
    // Filters must not open a way around it either.
    for (const query of [
      "jobs?q=SECRET",
      `jobs?q=${w.jobs[0]}`,
      "jobs?state=DONE,DEAD",
      `events?job=${w.jobs[0]}`,
      "events?type=DEAD",
      "ledger?q=SECRET",
      `overview?days=${DAYS}`,
    ])
      expect((await w.b.admin.get(`/api/${query}`).expect(200)).text, query).not.toContain("SECRET");
    for (const kind of ["jobs", "refunds"]) {
      const listed = async (key: string) =>
        (
          await request(w.app)
            .get(`/v1/${kind}?order_id=SECRET-0`)
            .set("Authorization", `Bearer ${key}`)
            .expect(200)
        ).body[kind];
      expect(await listed(w.b.key)).toEqual([]);
      expect(await listed(w.a.key)).toHaveLength(1); // the same question has an answer in A
    }
    expect(fake.touched).toEqual([]);
    expect(fake.down).toBe(false);
  });

  // The test above looks for words, so it cannot see a number that counts too much.
  it("counts nothing of A in the numbers and limits of an empty business", async () => {
    const w = await world();
    for (const i of [1, 2, 3]) {
      const { id } = (
        await w.a.admin.post("/api/jobs").set("Idempotency-Key", `failed-000${i}`).send(job).expect(201)
      ).body;
      fake.add("DEAD", id, { at: Date.now(), error: "HTTP 503", maybe_paid: false });
    }
    await copyOnce(pool, engine);
    await pool.query("UPDATE webhook_deliveries SET state = 'delivered'");
    await pool.query(
      "INSERT INTO webhook_endpoints (business_id, url) SELECT $1, 'https://x.example/' FROM generate_series(1, 9)",
      [w.a.id],
    );
    const look = async (who: any) => {
      const get = async (path: string) => (await who.get(`/api/${path}`).expect(200)).body;
      const { counts, latency, days, recent } = await get(`overview?days=${DAYS}`);
      const { alert, dead } = await get("status");
      return {
        counts,
        done: latency.jobs,
        days,
        recent: recent.length,
        alert: alert?.failed ?? 0,
        dead,
        checklist: await get("checklist"),
        spent: (await get("business")).spent,
      };
    };
    await w.a.admin.post("/api/lab").send({ scenario: "lost_reply" }).expect(202); // ticks "crash" for A
    const { id } = (await w.owner.post("/api/businesses").send({ name: "Empty" }).expect(201)).body;
    const empty = await login(w.app, "empty@example.com", "admin", id);
    const no = { refund: false, crash: false, key: false, webhook: false, call: false };
    expect(await look(empty)).toEqual({
      counts: {},
      done: 0,
      days: [0],
      recent: 0,
      alert: 0,
      dead: 0,
      checklist: no,
      spent: [],
    });
    // The same questions have answers in A, so the zeros above mean something.
    expect(await look(w.a.admin)).toMatchObject({
      done: 2,
      days: [7],
      recent: 6,
      alert: 4,
      dead: 4,
      checklist: { refund: true, crash: true, key: true, webhook: true, call: true },
      spent: [{ currency: "INR", cents: 3500 }],
    });

    // What A has used up must not count here.
    await w.a.admin.post("/api/business/webhooks").send({ url: "inbox:test" }).expect(400);
    await empty.post("/api/business/webhooks").send({ url: "inbox:test" }).expect(201);
    await empty.put("/api/business").send({ name: "Empty", daily_limit_cents: 500 }).expect(200);
    const { key } = (await empty.post("/api/business/keys").send({ name: "k", can_write: true }).expect(201))
      .body;
    await request(w.app)
      .post("/v1/refunds")
      .set("Authorization", `Bearer ${key}`)
      .set("Idempotency-Key", "secret-0000")
      .send({ ...order, order_total_cents: 500 })
      .expect(201);
  });

  it("refuses B when it names A as the business", async () => {
    const w = await world();
    const before = await w.owned();
    for (const r of forMembers(w))
      expect(
        (await send(w, r, await w.fill(r.path), w.b.admin, { "Lognity-Business": String(w.a.id) })).status,
        name(r),
      ).toBe(403);
    expect(
      (await w.b.admin.get("/api/me").set("Lognity-Business", String(w.a.id)).expect(200)).body.business.id,
    ).toBe(w.b.id);
    const unknown = await w.b.admin.get("/api/jobs").set("Lognity-Business", "9999").expect(403);
    const foreign = await w.b.admin.get("/api/jobs").set("Lognity-Business", String(w.a.id)).expect(403);
    expect(unknown.body).toEqual(foreign.body); // or B could count the businesses
    expect(await w.owned()).toEqual(before);
  });

  it("is not blind: A finds its own data in the same places", async () => {
    const w = await world();
    for (const path of [
      "jobs",
      `jobs/${w.jobs[1]}`,
      "overview",
      "events",
      "ledger",
      "lab",
      "business",
      "admin/users",
      "admin/audit",
    ])
      expect((await w.a.admin.get(`/api/${path}`).expect(200)).text, path).toMatch(MARK);
    const { body } = await w.a.admin.get("/api/status").expect(200);
    expect(body).toMatchObject({ dead: 1, engine: { interrupted: 1 } });
    expect(body.notices).toHaveLength(2);
    expect(body.engine.health).toBeUndefined(); // counts for the whole server
    expect((await w.b.admin.get("/api/status").expect(200)).body).toMatchObject({
      dead: 0,
      notices: [],
      engine: { interrupted: 0 },
    });
    expect((await w.a.admin.get("/api/ledger").expect(200)).body).toMatchObject({
      total: 4,
      repeated_calls: 0,
    });
  });

  it("lets a viewer change nothing, and an admin nothing that all businesses share", async () => {
    const w = await world();
    for (const r of forMembers(w).filter((x) => x.method !== "get"))
      expect((await send(w, r, await w.fill(r.path), w.viewer)).status, name(r)).toBe(403);
    for (const r of w.routes.filter((x) => OWNER.includes(name(x))))
      expect((await send(w, r, r.path, w.a.admin)).status, name(r)).toBe(403);
    expect(fake.touched).toEqual([]);
  });

  it("does not let the owner of the server look into a business without being a member", async () => {
    const w = await world();
    await pool.query("DELETE FROM members WHERE business_id = $1 AND user_id = 1", [w.a.id]);
    for (const r of forMembers(w))
      expect(
        (await send(w, r, await w.fill(r.path), w.owner, { "Lognity-Business": String(w.a.id) })).status,
        name(r),
      ).toBe(403);
  });
});

describe("people in more than one business", () => {
  const secret = (res: any) => res.body.url.split("#")[1] as string;

  it("lets somebody with an account accept an invitation, once", async () => {
    const w = await world();
    const invite = secret(await w.a.admin.post("/api/admin/invites").send({ role: "viewer" }).expect(201));
    expect((await w.b.admin.post("/api/auth/accept").send({ invite }).expect(200)).body).toEqual({
      business: w.a.id,
    });
    await w.b.admin.post("/api/auth/accept").send({ invite }).expect(404);
    expect((await w.b.admin.get("/api/me").expect(200)).body.businesses.map((x: any) => x.role)).toEqual([
      "viewer",
      "admin",
    ]);
    // Now each request has to say which one it means. Guessing could pay the wrong refund.
    expect((await w.b.admin.get("/api/jobs").expect(400)).body.code).toBe("which_business");
    await w.b.admin.get(`/api/jobs/${w.jobs[0]}`).set("Lognity-Business", String(w.a.id)).expect(200);
    await w.b.admin.get(`/api/jobs/${w.jobs[0]}`).set("Lognity-Business", String(w.b.id)).expect(404);
    await w.b.admin.post(`/api/jobs/${w.jobs[1]}/retry`).set("Lognity-Business", String(w.a.id)).expect(403); // viewer there
    // An invitation that changes nothing is not used up, and cannot raise a role.
    const again = secret(await w.a.admin.post("/api/admin/invites").send({ role: "admin" }).expect(201));
    await w.b.admin.post("/api/auth/accept").send({ invite: again }).expect(409);
    await request(w.app).get(`/api/invites/${again}`).expect(200);
  });

  it("does not let an admin of one business take over an account that reaches another", async () => {
    const w = await world();
    const idOf = async (email: string) =>
      (await pool.query("SELECT id FROM users WHERE email = $1", [email])).rows[0].id;
    const viewer = await idOf("secret-viewer@example.com");
    // Fine while the person works only here.
    const early = secret(await w.a.admin.post(`/api/admin/users/${viewer}/reset`).expect(201));
    // Then they join B, and the link from before must be dead.
    const invite = secret(await w.b.admin.post("/api/admin/invites").send({ role: "admin" }).expect(201));
    await w.viewer.post("/api/auth/accept").send({ invite }).expect(200);
    await request(w.app).post("/api/auth/reset").send({ token: early, password: "stolen horse" }).expect(404);
    await w.a.admin.post(`/api/admin/users/${viewer}/reset`).expect(403);
    await w.a.admin.post("/api/admin/users/1/reset").expect(403); // the owner is a member of A
    await w.owner
      .post(`/api/admin/users/${viewer}/reset`)
      .set("Lognity-Business", String(w.a.id))
      .expect(201);
  });

  it("removes somebody from one business only, and at once", async () => {
    const w = await world();
    const invite = secret(await w.b.admin.post("/api/admin/invites").send({ role: "operator" }).expect(201));
    await w.viewer.post("/api/auth/accept").send({ invite }).expect(200);
    const id = (await pool.query("SELECT id FROM users WHERE email = 'secret-viewer@example.com'")).rows[0]
      .id;
    await w.a.admin.delete(`/api/admin/users/${id}`).expect(200);
    await w.viewer.get("/api/jobs").set("Lognity-Business", String(w.a.id)).expect(403);
    await w.viewer.get("/api/jobs").expect(200); // only B is left
  });

  it("always keeps an admin, also when two admins remove each other", async () => {
    const w = await world();
    const second = await login(w.app, "second@example.com", "admin", w.b.id);
    const idOf = async (email: string) =>
      (await pool.query("SELECT id FROM users WHERE email = $1", [email])).rows[0].id;
    const [x, y] = [await idOf("bravo@example.com"), await idOf("second@example.com")];
    await pool.query("DELETE FROM members WHERE user_id = 1 AND business_id = $1", [w.b.id]);
    await Promise.all([w.b.admin.delete(`/api/admin/users/${y}`), second.delete(`/api/admin/users/${x}`)]);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM members WHERE business_id = $1 AND role = 'admin'",
      [w.b.id],
    );
    expect(rows[0].n).toBe(1);
  });
});

it("gives refunds from before there were businesses to the home business, also after a rebuild", async () => {
  const { app } = makeApp();
  const owner = await login(app);
  const { id } = (await owner.post("/api/businesses").send({ name: "Other" }).expect(201)).body;
  await engine.submit("u1:old-refund", { ...order, user_id: 1 });
  while ((await copyOnce(pool, engine)) > 0);
  const total = async (business: number) =>
    (await owner.get("/api/jobs").set("Lognity-Business", String(business)).expect(200)).body.total;
  expect([await total(1), await total(id)]).toEqual([1, 0]);
  await rebuildCopy(pool, engine);
  expect([await total(1), await total(id)]).toEqual([1, 0]);
  await owner.post("/api/jobs/job-1/retry").set("Lognity-Business", "1").expect(200);
  await owner.post("/api/jobs/job-1/retry").set("Lognity-Business", String(id)).expect(404);
});

it("finds refunds between two moments", async () => {
  const { app } = makeApp();
  const owner = await login(app);
  await owner.post("/api/jobs").set("Idempotency-Key", "dates-0001").send(job).expect(201);
  await copyOnce(pool, engine);
  const at = new Date((await owner.get("/api/jobs")).body.jobs[0].created_at).getTime();
  const count = async (from: number, to: number) =>
    (
      await owner
        .get(`/api/jobs?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`)
        .expect(200)
    ).body.total;
  expect([await count(at, at + 1), await count(at + 1, at + 9), await count(at - 9, at)]).toEqual([1, 0, 0]);
  await owner.get("/api/jobs?from=yesterday").expect(400);
});
