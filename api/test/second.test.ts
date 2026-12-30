// The second step at the login, emails, and clearing old data.
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { readConfig } from "../src/config.js";
import { Mailer, plainName, smtp, type Mail } from "../src/mail.js";
import { ownerLink } from "../src/owner-link.js";
import { appKey, base32, codeFor, stepAt } from "../src/second.js";
import { providers } from "../src/signin.js";
import { tidy } from "../src/tidy.js";
// @ts-expect-error plain JavaScript, shared with the browser tests
import { fakeSignIn } from "../../tests/fake_sign_in.mjs";
import { login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

beforeAll(setUp);
afterAll(tearDown);
beforeEach(reset);

const PASSWORD = "correct horse";
const MASTER = "m".repeat(32);
type App = ReturnType<typeof makeApp>["app"];
type Agent = ReturnType<typeof request.agent>;
const inbox: Mail[] = [];
const withMail = () => {
  inbox.length = 0;
  return makeApp({}, { mail: new Mailer(async (m) => void inbox.push(m), "http://lognity.test") }).app;
};
const linkIn = (m: Mail) => /#([A-Za-z0-9_-]{43})/.exec(m.text)![1]!;
const nextCode = async (email: string, ahead = 0) => {
  const {
    rows: [u],
  } = await pool.query("SELECT second_nonce AS n, second_last::float8 AS last FROM users WHERE email = $1", [
    email,
  ]);
  return codeFor(appKey(MASTER, u.n), Math.max(stepAt(), u.last + 1) + ahead);
};
async function turnOn(agent: Agent, email: string): Promise<string[]> {
  const { key } = (await agent.post("/api/auth/second/start").send({ password: PASSWORD }).expect(200)).body;
  const {
    rows: [u],
  } = await pool.query("SELECT second_nonce AS n FROM users WHERE email = $1", [email]);
  expect(key).toBe(base32(appKey(MASTER, u.n)).toUpperCase());
  return (
    await agent
      .post("/api/auth/second/confirm")
      .send({ code: codeFor(appKey(MASTER, u.n), stepAt() - 1) })
      .expect(200)
  ).body.codes;
}
const half = async (app: App, email = "a@example.com") => {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/login").send({ email, password: PASSWORD }).expect(200);
  expect(res.body).toEqual({ second: true });
  return agent;
};

it("makes the codes that RFC 6238 lists", () => {
  const key = Buffer.from("12345678901234567890");
  for (const [seconds, code] of [
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ] as const)
    expect(codeFor(key, Math.floor(seconds / 30))).toBe(code);
  expect(base32(Buffer.from("foobar"))).toBe("mzxw6ytboi"); // RFC 4648
});

it("asks for the code after the password, and the password alone opens nothing", async () => {
  const { app } = makeApp();
  const mine = await login(app);
  const otherDevice = request.agent(app);
  await otherDevice.post("/api/auth/login").send({ email: "a@example.com", password: PASSWORD }).expect(200);
  await turnOn(mine, "a@example.com");
  await mine.get("/api/me").expect(200);
  await otherDevice.get("/api/me").expect(401); // logged out when it was switched on

  const agent = await half(app);
  await agent.get("/api/me").expect(401);
  await agent.get("/api/jobs").expect(401);
  await agent.post("/api/auth/second").send({ code: "000000" }).expect(403);
  const code = await nextCode("a@example.com");
  await agent.post("/api/auth/second").send({ code }).expect(200);
  expect((await agent.get("/api/me").expect(200)).body.secondStep).toBe(true);
  // The same code a second time, as somebody who looked over a shoulder would try.
  await (await half(app)).post("/api/auth/second").send({ code }).expect(403);
  // Without the first step there is nothing to finish.
  await request(app)
    .post("/api/auth/second")
    .send({ code: await nextCode("a@example.com") })
    .expect(401);
});

it("does not keep the app's key, and needs the password to start", async () => {
  const { app } = makeApp();
  const agent = await login(app);
  await agent.post("/api/auth/second/start").send({ password: "wrong password" }).expect(403);
  await request(app).post("/api/auth/second/start").send({}).expect(401);
  const { key } = (await agent.post("/api/auth/second/start").send({ password: PASSWORD }).expect(200)).body;
  const { rows } = await pool.query("SELECT u::text AS all FROM users u");
  expect(rows[0].all.toUpperCase()).not.toContain(key);
  // Not on before the app has proved that it works.
  await agent.post("/api/auth/second/confirm").send({ code: "123456" }).expect(403);
  await request(app)
    .post("/api/auth/login")
    .send({ email: "a@example.com", password: PASSWORD })
    .expect(200, { email: "a@example.com" });
  await turnOn(agent, "a@example.com");
  await agent.post("/api/auth/second/start").send({ password: PASSWORD }).expect(409); // a borrowed browser cannot replace it
});

it("stops guessing after ten wrong codes, from any address and also at the same moment", async () => {
  const { app } = makeApp({ trustProxy: 1 });
  await turnOn(await login(app), "a@example.com");
  const agents = await Promise.all(Array.from({ length: 15 }, () => half(app)));
  const answers = await Promise.all(
    agents.map((a, i) =>
      a.post("/api/auth/second").set("X-Forwarded-For", `198.51.100.${i}`).send({ code: "000000" }),
    ),
  );
  expect(answers.filter((r) => r.status === 403)).toHaveLength(10);
  expect(answers.filter((r) => r.status === 429)).toHaveLength(5);
  await agents[0]!
    .post("/api/auth/second")
    .set("X-Forwarded-For", "198.51.100.99")
    .send({ code: await nextCode("a@example.com") })
    .expect(429);
  await pool.query("UPDATE users SET second_wrong_since = now() - interval '16 minutes'");
  await agents[0]!
    .post("/api/auth/second")
    .set("X-Forwarded-For", "198.51.100.99")
    .send({ code: await nextCode("a@example.com") })
    .expect(200);
});

it("lets one code in once, also when it is sent twice at the same moment", async () => {
  const { app } = makeApp();
  const [recovery] = await turnOn(await login(app), "a@example.com");
  for (const code of [await nextCode("a@example.com"), recovery!]) {
    const pair = await Promise.all([half(app), half(app)]);
    const got = await Promise.all(pair.map((a) => a.post("/api/auth/second").send({ code })));
    expect(got.map((r) => r.status).sort()).toEqual([200, 403]);
  }
});

it("takes each recovery code once, and new ones replace the old", async () => {
  const { app } = makeApp();
  const agent = await login(app);
  const codes = await turnOn(agent, "a@example.com");
  expect(new Set(codes).size).toBe(8);
  await (await half(app)).post("/api/auth/second").send({ code: codes[0]!.toUpperCase() }).expect(200);
  await (await half(app)).post("/api/auth/second").send({ code: codes[0] }).expect(403);
  await agent.post("/api/auth/second/codes").send({ code: "000000" }).expect(403);
  const fresh = (
    await agent
      .post("/api/auth/second/codes")
      .send({ code: await nextCode("a@example.com") })
      .expect(200)
  ).body.codes;
  await (await half(app)).post("/api/auth/second").send({ code: codes[1] }).expect(403);
  await (await half(app)).post("/api/auth/second").send({ code: fresh[1] }).expect(200);
  await agent.post("/api/auth/second/off").send({ code: "000000" }).expect(403);
  await agent.post("/api/auth/second/off").send({ code: fresh[2] }).expect(200);
  await request(app)
    .post("/api/auth/login")
    .send({ email: "a@example.com", password: PASSWORD })
    .expect(200, { email: "a@example.com" });
});

it("cannot use one person's code for another", async () => {
  const { app } = makeApp();
  const one = await login(app, "one@example.com");
  const two = await login(app, "two@example.com");
  const theirs = await turnOn(one, "one@example.com");
  await turnOn(two, "two@example.com");
  const agent = await half(app, "two@example.com");
  await agent.post("/api/auth/second").send({ code: theirs[0] }).expect(403);
  await agent
    .post("/api/auth/second")
    .send({ code: await nextCode("one@example.com") })
    .expect(403);
  await (await half(app, "one@example.com")).post("/api/auth/second").send({ code: theirs[0] }).expect(200); // still good for its owner
});

it("ends a half-finished login when the password changes", async () => {
  const { app } = makeApp();
  const agent = await login(app);
  await turnOn(agent, "a@example.com");
  const thief = await half(app);
  await agent
    .post("/api/auth/password")
    .send({ current: PASSWORD, next: "another fine password" })
    .expect(200);
  await thief
    .post("/api/auth/second")
    .send({ code: await nextCode("a@example.com") })
    .expect(401);
});

it("asks for the code after Google too", async () => {
  const world = fakeSignIn();
  await new Promise<void>((r) => world.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(world.server.address() as AddressInfo).port}`;
  world.person = { id: "1", email: "g@example.com", verified: true };
  try {
    const { app } = makeApp({ signIn: providers({ google: { id: "g-id", secret: "google-secret" } }, base) });
    const agent = await login(app);
    const go = async (who: Agent, kind: string, body: object) => {
      const { url } = (await who.post(`/api/auth/with/google/${kind}`).send(body).expect(200)).body;
      const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
      return (await who.get(back.pathname + back.search).expect(303)).headers.location;
    };
    await go(agent, "connect", { password: PASSWORD });
    await turnOn(agent, "a@example.com");
    const fresh = request.agent(app);
    expect(await go(fresh, "start", {})).toBe("/login?step=code");
    await fresh.get("/api/me").expect(401);
    await fresh
      .post("/api/auth/second")
      .send({ code: await nextCode("a@example.com") })
      .expect(200);
    await fresh.get("/api/me").expect(200);
  } finally {
    world.server.close();
  }
});

it("lets the owner's command and an admin's link end the second step, but not an emailed link", async () => {
  const app = withMail();
  const owner = await login(app, "owner@example.com");
  const person = await login(app, "p@example.com");
  await turnOn(person, "p@example.com");
  await turnOn(owner, "owner@example.com");
  const next = { password: "another fine password" };

  await request(app).post("/api/auth/forgot").send({ email: "P@example.com" }).expect(202);
  await vi.waitFor(() => expect(inbox).toHaveLength(1));
  const viaMail = request.agent(app);
  expect(
    (
      await request(app)
        .get(`/api/invites/${linkIn(inbox[0]!)}`)
        .expect(200)
    ).body.ends_second,
  ).toBe(false);
  await viaMail
    .post("/api/auth/reset")
    .send({ token: linkIn(inbox[0]!), ...next })
    .expect(200, { second: true });
  await viaMail.get("/api/me").expect(401);

  const {
    rows: [{ id }],
  } = await pool.query("SELECT id FROM users WHERE email = 'p@example.com'");
  const url: string = (await owner.post(`/api/admin/users/${id}/reset`).expect(201)).body.url;
  expect(
    (
      await request(app)
        .get(`/api/invites/${url.split("#")[1]}`)
        .expect(200)
    ).body.ends_second,
  ).toBe(true);
  await request(app)
    .post("/api/auth/reset")
    .send({ token: url.split("#")[1], ...next })
    .expect(200, { ok: true });
  const cmd = await ownerLink(pool, "http://lognity.test");
  await request(app)
    .post("/api/auth/reset")
    .send({ token: cmd!.url.split("#")[1], ...next })
    .expect(200, { ok: true });
});

it("answers the same for an email it does not know, and sends nothing", async () => {
  const app = withMail();
  await login(app);
  const known = await request(app).post("/api/auth/forgot").send({ email: "a@example.com" });
  const unknown = await request(app).post("/api/auth/forgot").send({ email: "nobody@example.com" });
  expect([unknown.status, unknown.body]).toEqual([known.status, known.body]);
  await vi.waitFor(() => expect(inbox).toHaveLength(1));
  expect(inbox[0]!.to).toBe("a@example.com");
  // Only the newest emailed link works. An admin's link is left alone.
  const first = linkIn(inbox[0]!);
  await request(app).post("/api/auth/forgot").send({ email: "a@example.com" });
  await vi.waitFor(() => expect(inbox).toHaveLength(2));
  await request(app).get(`/api/invites/${first}`).expect(404);
  // Nobody's inbox can be flooded.
  for (let i = 0; i < 8; i++)
    await request(app).post("/api/auth/forgot").send({ email: "a@example.com" }).expect(202);
  await new Promise((r) => setTimeout(r, 200));
  expect(inbox).toHaveLength(5);
});

it("cannot be made to cancel an admin's link by asking for an email", async () => {
  const app = withMail();
  const owner = await login(app, "owner@example.com");
  await login(app, "p@example.com");
  const url: string = (await owner.post("/api/admin/users/2/reset").expect(201)).body.url;
  await request(app).post("/api/auth/forgot").send({ email: "p@example.com" }).expect(202);
  await vi.waitFor(() => expect(inbox).toHaveLength(1));
  await request(app)
    .get(`/api/invites/${url.split("#")[1]}`)
    .expect(200);
});

it("emails an invitation, and never puts a business's own link into it", async () => {
  const app = withMail();
  const owner = await login(app, "owner@example.com");
  await pool.query("UPDATE businesses SET name = 'Win a prize at evil.example/now'");
  const { body } = await owner
    .post("/api/admin/invites")
    .send({ role: "viewer", email: "new@example.com" })
    .expect(201);
  expect(body.sent).toBe(true);
  expect(inbox[0]!.text).toContain(body.url);
  expect(inbox[0]!.text).not.toContain("evil");
  expect(plainName("Kettle & Co")).toBe("Kettle & Co");
  expect(plainName("one\r\nBcc: x")).toBe("a business");
  await owner
    .post("/api/admin/invites")
    .send({ role: "viewer", email: "a@example.com, b@example.com" })
    .expect(400);
  const operator = await login(app, "op@example.com", "operator");
  await operator.post("/api/admin/invites").send({ role: "viewer", email: "x@example.com" }).expect(403);
  // It works like a copied one.
  const guest = request.agent(app);
  await guest
    .post("/api/auth/register")
    .send({ email: "new@example.com", password: PASSWORD, invite: linkIn(inbox[0]!) })
    .expect(201);
});

it("says so when emails are not set up or do not go out, and the link still works", async () => {
  const off = makeApp().app;
  const owner = await login(off, "owner@example.com");
  await request(off).post("/api/auth/forgot").send({ email: "owner@example.com" }).expect(404);
  await owner.post("/api/admin/invites").send({ role: "viewer", email: "x@example.com" }).expect(400);
  expect((await request(off).get("/api/setup")).body.email).toBe(false);

  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const broken = new Mailer(async () => {
    throw Object.assign(new Error("535 for secret@example.com"), { code: "EAUTH" });
  }, "http://lognity.test");
  const app = makeApp({}, { mail: broken }).app;
  const again = request.agent(app);
  await again.post("/api/auth/login").send({ email: "owner@example.com", password: PASSWORD }).expect(200);
  const { body } = await again
    .post("/api/admin/invites")
    .send({ role: "viewer", email: "x@example.com" })
    .expect(201);
  expect(body.sent).toBe(false);
  await request(app)
    .get(`/api/invites/${body.url.split("#")[1]}`)
    .expect(200);
  expect(log.mock.calls.flat().join()).toBe("an email was not sent: EAUTH");
  log.mockRestore();
});

it("sends no more than 200 emails a day", async () => {
  let sent = 0;
  const mailer = new Mailer(async () => void sent++, "http://lognity.test");
  for (let i = 0; i < 210; i++) await mailer.post(`${i}@example.com`, "x", ["x"]);
  expect(sent).toBe(200);
});

// A real SMTP conversation, up to the message itself.
const mailServer = (offersTls: boolean) => {
  const heard: string[] = [];
  const server = createServer((socket) => {
    let data = false;
    socket.write("220 test\r\n");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      for (const line of chunk.toString().split("\r\n").filter(Boolean)) {
        heard.push(line);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 ok\r\n");
          }
          continue;
        }
        if (/^EHLO/i.test(line)) socket.write(offersTls ? "250-test\r\n250 STARTTLS\r\n" : "250 test\r\n");
        else if (/^DATA/i.test(line)) {
          data = true;
          socket.write("354 go\r\n");
        } else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
        else socket.write("250 ok\r\n");
      }
    });
  });
  return { heard, server };
};
it("speaks SMTP, and refuses to send over an open line", async () => {
  const { heard, server } = mailServer(false);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const settings = {
    host: "127.0.0.1",
    port,
    secure: false,
    user: "",
    password: "",
    from: "Lognity <hello@example.com>",
  };
  try {
    await smtp({ ...settings, plain: true })({ to: "a@example.com", subject: "Hello", text: "one line" });
    expect(heard).toEqual(
      expect.arrayContaining([
        "MAIL FROM:<hello@example.com>",
        "RCPT TO:<a@example.com>",
        "Subject: Hello",
        "one line",
      ]),
    );
    heard.length = 0;
    await expect(
      smtp({ ...settings, plain: false, user: "u", password: "top-secret" })({
        to: "a@example.com",
        subject: "x",
        text: "x",
      }),
    ).rejects.toThrow();
    expect(heard.join()).not.toMatch(/AUTH|MAIL FROM/);
  } finally {
    server.close();
  }
});

it("checks the email settings, and does not repeat the password", () => {
  const env = { LOGNITY_DEMO: "1" };
  expect(readConfig(env).mail).toBeNull();
  expect(
    readConfig({ ...env, SMTP_URL: "smtps://me%40x.com:p%40ss@mail.example.com", MAIL_FROM: "a@example.com" })
      .mail,
  ).toMatchObject({
    host: "mail.example.com",
    port: 465,
    secure: true,
    user: "me@x.com",
    password: "p@ss",
    plain: false,
  });
  expect(
    readConfig({ ...env, SMTP_URL: "smtp://u:p@mail.example.com", MAIL_FROM: "a@example.com" }).mail,
  ).toMatchObject({ port: 587, secure: false, plain: false });
  expect(() => readConfig({ ...env, MAIL_FROM: "a@example.com" })).toThrow(/both/);
  for (const bad of ["https://u:hunter22@x.com", "u:hunter22@x.com:465"]) {
    let message = "";
    try {
      readConfig({ ...env, SMTP_URL: bad, MAIL_FROM: "a@example.com" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/SMTP_URL/);
    expect(message).not.toContain("hunter22");
  }
});

it("clears what has expired, and never a job or the record that it was paid", async () => {
  const { app, copier } = makeApp();
  const agent = await login(app);
  await agent
    .post("/api/jobs")
    .set("Idempotency-Key", "old-0001")
    .send({ type: "refund", order_id: "OLD-1", amount_cents: 500, currency: "INR" })
    .expect(201);
  const { copyOnce } = await import("../src/copier.js");
  const { engine } = await import("./helpers.js");
  await copyOnce(pool, engine);
  void copier;
  await pool.query(
    "UPDATE jobs SET created_at = now() - interval '5 years', updated_at = now() - interval '5 years'",
  );
  await pool.query("UPDATE reservations SET at = now() - interval '5 years'");
  await pool.query(`INSERT INTO refund_links (token_hash, business_id, order_id, amount_cents, currency, reason, expires_at, claimed_at) VALUES
    ('a', 1, 'gone', 1, 'INR', 'private', now() - interval '91 days', now() - interval '95 days'),
    ('b', 1, 'stays', 1, 'INR', 'x', now() - interval '91 days', now() - interval '89 days'),
    ('c', 1, 'open', 1, 'INR', null, now() + interval '1 day', null)`);
  await pool.query("INSERT INTO sessions VALUES ('old', 1, now() - interval '1 minute')");
  await pool.query(
    "INSERT INTO invites (token_hash, role, business_id, expires_at) VALUES ('old', 'viewer', 1, now() - interval '1 minute'), ('new', 'viewer', 1, now() + interval '1 day')",
  );
  const before = await pool.query(
    "SELECT (SELECT count(*) FROM jobs) AS j, (SELECT count(*) FROM events) AS e, (SELECT count(*) FROM reservations) AS r, (SELECT count(*) FROM audit_log) AS a",
  );
  expect(await tidy(pool)).toBe(3);
  expect(await tidy(pool)).toBe(0);
  const after = await pool.query(
    "SELECT (SELECT count(*) FROM jobs) AS j, (SELECT count(*) FROM events) AS e, (SELECT count(*) FROM reservations) AS r, (SELECT count(*) FROM audit_log) AS a",
  );
  expect(after.rows).toEqual(before.rows);
  expect(
    (await pool.query("SELECT order_id FROM refund_links ORDER BY id")).rows.map((r) => r.order_id),
  ).toEqual(["stays", "open"]);
  await agent.get("/api/me").expect(200);
});
