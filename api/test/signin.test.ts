// Create account, and signing in with Google and GitHub, against a stand-in for both.
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { providers } from "../src/signin.js";
// @ts-expect-error plain JavaScript, shared with the browser tests
import { fakeSignIn } from "../../tools/fake_sign_in.mjs";
import { login, makeApp, pool, reset, setUp, tearDown } from "./helpers.js";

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
beforeEach(async () => {
  await reset();
  world.person = { id: "1001", email: "new@example.com", verified: true };
});

type Agent = ReturnType<typeof request.agent>;
const PASSWORD = "correct horse";
const open = (options = {}) =>
  makeApp({
    signup: true,
    signupPassword: true,
    signIn: providers(
      { google: { id: "g-id", secret: "google-secret" }, github: { id: "h-id", secret: "github-secret" } },
      base,
    ),
    ...options,
  }).app;
// What the browser does: ask us, go to the provider, and come back.
const leave = async (agent: Agent, which = "google", kind = "start", body = {}) => {
  const { url } = (await agent.post(`/api/auth/with/${which}/${kind}`).send(body).expect(200)).body;
  const back = new URL((await fetch(url, { redirect: "manual" })).headers.get("location")!);
  return back.pathname + back.search;
};
const comeBack = async (agent: Agent, path: string) =>
  (await agent.get(path).expect(303)).headers.location as string;
const trip = async (agent: Agent, which = "google", kind = "start", body = {}) =>
  comeBack(agent, await leave(agent, which, kind, body));
const me = async (agent: Agent) => (await agent.get("/api/me").expect(200)).body;
const count = async (table: string) =>
  (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;

it("lets a stranger make an account that sees only a business of its own", async () => {
  const app = open();
  await login(app, "owner@example.com");
  const agent = request.agent(app);
  expect((await agent.get("/api/setup")).body).toMatchObject({
    needsFirstAccount: false,
    signup: true,
    signupPassword: true,
    signIn: [
      { id: "google", name: "Google" },
      { id: "github", name: "GitHub" },
    ],
  });
  await agent
    .post("/api/auth/register")
    .send({ email: "new@example.com", password: PASSWORD, business: "New shop" })
    .expect(201);
  const mine = await me(agent);
  expect(mine).toMatchObject({
    owner: false,
    business: { name: "New shop", role: "admin" },
    hasPassword: true,
  });
  expect(mine.businesses).toHaveLength(1);
  await agent.get("/api/jobs").set("Lognity-Business", "1").expect(403);
  await agent.post("/api/admin/pause").expect(403);
  // Somebody else's email cannot be taken over by making it again.
  const again = await request(app)
    .post("/api/auth/register")
    .send({ email: "owner@example.com", password: "another password" })
    .expect(409);
  expect(again.body.code).toBe("email_taken");
  await request(app)
    .post("/api/auth/login")
    .send({ email: "owner@example.com", password: PASSWORD })
    .expect(200);
});

it("needs an invitation when sign-up is off, by password and by Google", async () => {
  const app = open({ signup: false });
  await login(app, "owner@example.com");
  await request(app)
    .post("/api/auth/register")
    .send({ email: "new@example.com", password: PASSWORD })
    .expect(403);
  expect(await trip(request.agent(app))).toBe("/login?problem=invite_needed&with=google");
  expect(await count("users")).toBe(1);
});

it.each(["google", "github"])(
  "makes an account with %s, and finds it again after the email changed",
  async (which) => {
    const app = open();
    await login(app, "owner@example.com");
    const agent = request.agent(app);
    expect(await trip(agent, which)).toBe("/app");
    const first = await me(agent);
    expect(first).toMatchObject({
      email: "new@example.com",
      owner: false,
      hasPassword: false,
      connected: [which],
    });
    world.person = { ...world.person, email: "married@example.com" };
    const later = request.agent(app);
    expect(await trip(later, which)).toBe("/app");
    expect((await me(later)).email).toBe("new@example.com");
    expect(await count("users")).toBe(2);
    // No password also means that no password works.
    for (const password of ["", "null", PASSWORD])
      await request(app).post("/api/auth/login").send({ email: "new@example.com", password }).expect(401);
  },
);

it("does not hand over an account because the email is the same", async () => {
  const app = open();
  await login(app, "owner@example.com");
  world.person = { id: "666", email: "owner@example.com", verified: true };
  const thief = request.agent(app);
  expect(await trip(thief)).toBe("/login?problem=email_taken&with=google");
  await thief.get("/api/me").expect(401);
  world.person = { id: "667", email: "nobody@example.com", verified: false };
  expect(await trip(thief, "github")).toBe("/login?problem=no_email&with=github");
  expect(await count("users")).toBe(1);
});

it("never makes the first account, which owns the server", async () => {
  expect(await trip(request.agent(open()))).toBe("/login?problem=first_account&with=google");
  expect(await count("users")).toBe(0);
});

it("connects to an account only with its password, and then logs in to it", async () => {
  const app = open({ signup: false });
  const owner = await login(app, "owner@example.com");
  await owner.post("/api/auth/with/google/connect").send({}).expect(403);
  await owner.post("/api/auth/with/google/connect").send({ password: "wrong password" }).expect(403);
  expect(await trip(owner, "google", "connect", { password: PASSWORD })).toBe(
    "/app/settings?connected=google",
  );
  const elsewhere = request.agent(app);
  expect(await trip(elsewhere)).toBe("/app");
  expect(await me(elsewhere)).toMatchObject({
    email: "owner@example.com",
    owner: true,
    connected: ["google"],
  });

  // One Google account opens one Lognity account.
  const other = await login(app, "other@example.com");
  expect(await trip(other, "google", "connect", { password: PASSWORD })).toBe(
    "/app/settings?problem=used_elsewhere&with=google",
  );
  await owner.delete("/api/auth/with/google").expect(200);
  expect(await trip(request.agent(app))).toBe("/login?problem=invite_needed&with=google");
});

it("keeps the last way in, and a password link closes the others", async () => {
  const app = open();
  const owner = await login(app, "owner@example.com");
  const agent = request.agent(app);
  await trip(agent);
  expect((await agent.delete("/api/auth/with/google").expect(409)).body.code).toBe("only_way_in");
  const { id } = (await pool.query("SELECT id FROM users WHERE email = 'new@example.com'")).rows[0];
  await pool.query("INSERT INTO members (user_id, business_id, role) VALUES (1, 2, 'admin')"); // now the owner may make a link
  const { url } = (await owner.post(`/api/admin/users/${id}/reset`).set("Lognity-Business", "2").expect(201))
    .body;
  await request(app)
    .post("/api/auth/reset")
    .send({ token: url.split("#")[1], password: "quite another one" })
    .expect(200);
  await agent.get("/api/me").expect(401);
  expect(await count("identities")).toBe(0);
});

it("joins the business of an invitation", async () => {
  const app = open({ signup: false });
  const owner = await login(app, "owner@example.com");
  const invite = (await owner.post("/api/admin/invites").send({ role: "viewer" }).expect(201)).body.url.split(
    "#",
  )[1];
  const agent = request.agent(app);
  expect(await trip(agent, "github", "start", { invite })).toBe("/app");
  expect(await me(agent)).toMatchObject({ business: { id: 1, role: "viewer" } });
  world.person = { id: "2002", email: "late@example.com", verified: true };
  expect(await trip(request.agent(app), "github", "start", { invite })).toBe(
    "/login?problem=bad_invite&with=github",
  );
  expect(await count("users")).toBe(2); // nothing is left of the failed one
});

it("refuses a way back that this browser did not start, that was used, or that is too old", async () => {
  const app = open();
  await login(app, "owner@example.com");
  const [mine, theirs] = [request.agent(app), request.agent(app)];
  const expired = "/login?problem=expired&with=google";
  const link = await leave(theirs); // an attacker logs in, and sends the last link to somebody
  expect(await comeBack(mine, link)).toBe(expired);
  await mine.get("/api/me").expect(401);
  await leave(mine); // also when that person is on a trip of their own
  expect(await comeBack(mine, link)).toBe(expired);

  expect(await comeBack(theirs, link)).toBe("/app");
  expect(await comeBack(theirs, link)).toBe(expired);
  // Once, also for somebody who copied the cookie together with the link.
  const copied = `lognity_signin=${new URLSearchParams(link.split("?")[1]).get("state")}`;
  expect((await request(app).get(link).set("Cookie", copied).expect(303)).headers.location).toBe(expired);
  const old = await leave(mine);
  await pool.query("UPDATE sign_ins SET expires_at = now() - interval '1 second'");
  expect(await comeBack(mine, old)).toBe(expired);
  const wrong = (await leave(mine)).replace("/google/", "/github/"); // started at the other one
  expect(await comeBack(mine, wrong)).toBe("/login?problem=expired&with=github");
});

it("limits how many trips start, but not the way back", async () => {
  const app = open({ loginLimit: 3 });
  await login(app, "owner@example.com"); // one
  const agent = request.agent(app);
  const link = await leave(agent);
  await leave(request.agent(app));
  await agent.post("/api/auth/with/google/start").send({}).expect(429);
  expect(await comeBack(agent, link)).toBe("/app");
});

it("says so when the person cancels, and when the provider does not accept the code", async () => {
  const app = open();
  await login(app, "owner@example.com");
  const agent = request.agent(app);
  world.person = null;
  expect(await trip(agent)).toBe("/login?problem=cancelled&with=google");
  world.person = { id: "1", email: "a@example.com", verified: true };
  for (const which of ["google", "github"])
    expect(await comeBack(agent, (await leave(agent, which)).replace(/code=\w+/, "code=made-up"))).toBe(
      `/login?problem=failed&with=${which}`,
    );
  await agent.post("/api/auth/with/facebook/start").send({}).expect(404);
  await request(makeApp().app).post("/api/auth/with/google/start").send({}).expect(404); // not set up
  expect((await request(makeApp().app).get("/api/setup")).body).toMatchObject({ signup: false, signIn: [] });
});
