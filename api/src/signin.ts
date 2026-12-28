// Signing in with another platform (OAuth 2, code flow with PKCE).
//
//  1. POST .../start    we make a random state and verifier, keep them, and send the browser away
//  2. the provider asks the person, and sends the browser back with a code
//  3. GET .../callback  we swap the code for a token, server to server, and ask who it is
//
// An account is found by the provider's ID for the person, never by email alone. Otherwise
// somebody could register your email first and be handed your Google login later.
import { createHash } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { joinBusiness, openAccount } from "./accounts.js";
import { findUser, type User } from "./auth.js";
import { Refused } from "./businesses.js";
import type { Strangers } from "./config.js";
import { inTransaction, type Client, type Pool } from "./db.js";
import { letIn } from "./second.js";
import { randomToken, sha256 } from "./secrets.js";

export interface Provider {
  id: "google" | "github";
  name: string;
  clientId: string;
  clientSecret: string;
  authorize: string;
  token: string;
  api: string;
  scope: string;
}
interface Person {
  subject: string;
  email: string;
  verified: boolean;
}

const COOKIE = "lognity_signin";
const MINUTES = 10;

// `test` stands in for the real ones, and works only on your own computer: see config.ts.
export function providers(
  keys: Record<string, { id: string; secret: string } | null>,
  test = "",
): Provider[] {
  const known = [
    {
      id: "google",
      name: "Google",
      authorize: "https://accounts.google.com/o/oauth2/v2/auth",
      token: "https://oauth2.googleapis.com/token",
      api: "https://openidconnect.googleapis.com/v1",
      scope: "openid email",
    },
    {
      id: "github",
      name: "GitHub",
      authorize: "https://github.com/login/oauth/authorize",
      token: "https://github.com/login/oauth/access_token",
      api: "https://api.github.com",
      scope: "user:email",
    },
  ] as const;
  return known.flatMap((p) => {
    const key = keys[p.id];
    if (!key) return [];
    return [
      {
        ...p,
        ...(test && {
          authorize: `${test}/${p.id}/authorize`,
          token: `${test}/${p.id}/token`,
          api: `${test}/${p.id}`,
        }),
        clientId: key.id,
        clientSecret: key.secret,
      },
    ];
  });
}

async function ask(url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, {
    ...init,
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { accept: "application/json", "user-agent": "lognity", ...init.headers },
  });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return res.json();
}
async function whoIs(p: Provider, code: string, verifier: string, back: string): Promise<Person> {
  const { access_token } = await ask(p.token, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: back,
      client_id: p.clientId,
      client_secret: p.clientSecret,
      code_verifier: verifier,
    }),
  });
  if (typeof access_token !== "string" || !access_token) throw new Error("no access token"); // GitHub reports errors with 200
  const headers = { authorization: `Bearer ${access_token}` };
  if (p.id === "google") {
    const me = z
      .object({ sub: z.string().min(1), email: z.string(), email_verified: z.boolean().default(false) })
      .parse(await ask(`${p.api}/userinfo`, { headers }));
    return { subject: me.sub, email: me.email.toLowerCase(), verified: me.email_verified };
  }
  const [me, emails] = await Promise.all([
    ask(`${p.api}/user`, { headers }),
    ask(`${p.api}/user/emails`, { headers }),
  ]);
  const main = z
    .array(z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }))
    .parse(emails)
    .find((e) => e.primary);
  return {
    subject: String(z.number().int().parse(me.id)),
    email: (main?.email ?? "").toLowerCase(),
    verified: main?.verified ?? false,
  };
}

// Something the person can act on. The login page turns the code into a sentence.
class Problem extends Error {}

export function signInRoutes(
  app: Express,
  pool: Pool,
  o: {
    person: RequestHandler;
    attempts: RequestHandler[];
    list: Provider[];
    publicUrl: string;
    secure: boolean;
    master: string;
    signup: boolean;
    strangers: Strangers | null;
  },
): void {
  const me = (res: Response) => res.locals.user as User;
  const find = (id: unknown) => {
    const p = o.list.find((x) => x.id === id);
    if (!p) throw new Refused(404, "not_set_up", "Signing in with this platform is not set up here.");
    return p;
  };
  const back = (p: Provider) => `${o.publicUrl}/api/auth/with/${p.id}/callback`;

  const start = async (res: Response, p: Provider, userId: number | null, invite: string | null) => {
    const [state, verifier] = [randomToken(), randomToken()];
    await pool.query("DELETE FROM sign_ins WHERE expires_at < now()");
    await pool.query(
      "INSERT INTO sign_ins (state_hash, provider, verifier, user_id, invite_hash, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))",
      [sha256(state), p.id, verifier, userId, invite && sha256(invite), MINUTES],
    );
    // Ties the trip to this browser, so nobody can send you a link that logs you in as them.
    // "lax", because the way back starts on the provider's site.
    res.cookie(COOKIE, state, {
      httpOnly: true,
      sameSite: "lax",
      secure: o.secure,
      path: "/api/auth/with",
      maxAge: MINUTES * 60_000,
    });
    const url = new URL(p.authorize);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: p.clientId,
      redirect_uri: back(p),
      scope: p.scope,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      ...(p.id === "google" && { prompt: "select_account" }),
    }).toString();
    res.json({ url: url.toString() });
  };
  const Invite = z.strictObject({
    invite: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/, "is not valid")
      .optional(),
  });
  app.post("/api/auth/with/:provider/start", o.attempts, async (req: Request, res: Response) =>
    start(res, find(req.params.provider), null, Invite.parse(req.body ?? {}).invite ?? null),
  );
  app.post("/api/auth/with/:provider/connect", o.person, o.attempts, async (req: Request, res: Response) => {
    // A new way in lasts longer than a session, so a borrowed browser must not be enough.
    const { password } = z.strictObject({ password: z.string().max(200).default("") }).parse(req.body ?? {});
    const {
      rows: [user],
    } = await pool.query("SELECT password_hash IS NOT NULL AS password FROM users WHERE id = $1", [
      me(res).id,
    ]);
    if (user.password && !(await findUser(pool, me(res).email, password)))
      throw new Refused(403, "wrong_password", "the password is wrong");
    await start(res, find(req.params.provider), me(res).id, null);
  });

  // Finds or makes the account. Returns whose session to start.
  const settle = async (
    c: Client,
    p: Provider,
    who: Person,
    trip: { user_id: string | null; invite_hash: Buffer | null },
  ) => {
    const {
      rows: [known],
    } = await c.query(
      "SELECT i.user_id::float8 AS id, u.email FROM identities i JOIN users u ON u.id = i.user_id WHERE provider = $1 AND subject = $2",
      [p.id, who.subject],
    );
    const keep = (userId: number) =>
      c.query("INSERT INTO identities (provider, subject, user_id, email) VALUES ($1, $2, $3, $4)", [
        p.id,
        who.subject,
        userId,
        who.email,
      ]);
    if (trip.user_id !== null) {
      const id = Number(trip.user_id);
      if (known && known.id !== id) throw new Problem("used_elsewhere");
      if (
        (
          await c.query("SELECT 1 FROM identities WHERE user_id = $1 AND provider = $2 AND subject <> $3", [
            id,
            p.id,
            who.subject,
          ])
        ).rowCount
      )
        throw new Problem("has_another");
      if (!known) {
        await keep(id);
        await c.query(
          "INSERT INTO audit_log (user_id, email, business_id, action, target) SELECT id, email, (SELECT min(business_id) FROM members WHERE user_id = $1), 'user.connect', $2 FROM users WHERE id = $1",
          [id, p.name],
        );
      }
      return null; // already logged in
    }
    if (known) {
      if (trip.invite_hash) await joinBusiness(c, trip.invite_hash, known.id);
      return known as { id: number; email: string };
    }
    if (!who.verified || !z.email().max(200).safeParse(who.email).success) throw new Problem("no_email");
    if (!(await c.query("SELECT 1 FROM users LIMIT 1")).rowCount) throw new Problem("first_account"); // the owner needs a password and maybe a code
    if (!trip.invite_hash && !o.signup) throw new Problem("invite_needed");
    const id = await openAccount(
      c,
      { email: who.email, hash: null, invite: trip.invite_hash, business: "My business" },
      o.strangers,
    );
    if (id === null) throw new Problem("email_taken");
    await keep(id);
    return { id, email: who.email };
  };

  // Not counted as an attempt: there is nothing to guess here, the state is 256 random bits
  // and in a cookie too. /start is counted, and nobody should end a trip on an error page.
  app.get("/api/auth/with/:provider/callback", async (req: Request, res: Response) => {
    const p = find(req.params.provider);
    const cookie = (req.headers.cookie ?? "")
      .split(";")
      .map((c) => c.trim().split("="))
      .find(([name]) => name === COOKIE)?.[1];
    res.clearCookie(COOKIE, { path: "/api/auth/with" });
    const { state, code, error } = z
      .object({
        state: z.string().max(200).catch(""),
        code: z.string().max(2000).catch(""),
        error: z.string().max(200).catch(""),
      })
      .parse(req.query);
    let connecting = false;
    try {
      if (!state || state !== cookie) throw new Problem("expired");
      const {
        rows: [trip],
      } = await pool.query(
        "DELETE FROM sign_ins WHERE state_hash = $1 AND provider = $2 AND expires_at > now() RETURNING verifier, user_id, invite_hash",
        [sha256(state), p.id],
      );
      if (!trip) throw new Problem("expired");
      connecting = trip.user_id !== null;
      if (error || !code) throw new Problem("cancelled");
      const who = await whoIs(p, code, trip.verifier, back(p));
      const user = await inTransaction(pool, (c) => settle(c, p, who, trip));
      if (!user) return res.redirect(303, `/app/settings?connected=${p.id}`);
      res.redirect(303, (await letIn(pool, res, user.id, o)) ? "/app" : "/login?step=code");
    } catch (err) {
      let problem = "failed";
      if (err instanceof Problem) problem = err.message;
      else if (err instanceof Refused)
        problem = ["already_member", "full_today"].includes(err.code) ? err.code : "bad_invite";
      else console.error(`signing in with ${p.name} failed: ${(err as Error).message}`); // holds no code and no token
      res.redirect(303, `${connecting ? "/app/settings" : "/login"}?problem=${problem}&with=${p.id}`);
    }
  });

  app.delete("/api/auth/with/:provider", o.person, async (req: Request, res: Response) => {
    const id = z.enum(["google", "github"]).parse(req.params.provider);
    await inTransaction(pool, async (c) => {
      const {
        rows: [user],
      } = await c.query("SELECT password_hash IS NOT NULL AS password FROM users WHERE id = $1 FOR UPDATE", [
        me(res).id,
      ]);
      const { rowCount: ways } = await c.query("SELECT 1 FROM identities WHERE user_id = $1", [me(res).id]);
      if (!user.password && ways! < 2)
        throw new Refused(
          409,
          "only_way_in",
          "This is your only way to log in. Ask an admin for a password link first.",
        );
      if (
        (await c.query("DELETE FROM identities WHERE user_id = $1 AND provider = $2", [me(res).id, id]))
          .rowCount
      )
        await c.query(
          "INSERT INTO audit_log (user_id, email, business_id, action, target) VALUES ($1, $2, (SELECT min(business_id) FROM members WHERE user_id = $1), 'user.disconnect', $3)",
          [me(res).id, me(res).email, id === "google" ? "Google" : "GitHub"],
        );
    });
    res.json({ ok: true });
  });
}
