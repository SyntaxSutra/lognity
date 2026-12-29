import { timingSafeEqual } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { audit } from "./audit.js";
import {
  endOtherSessions,
  endSession,
  findUser,
  hashPassword,
  rememberDevice,
  ROLES,
  startSession,
  type Business,
  type User,
} from "./auth.js";
import type { Strangers } from "./config.js";
import { inTransaction, type Client, type Pool } from "./db.js";
import { Refused } from "./businesses.js";
import { plainName, type Mailer } from "./mail.js";
import { endSecond, letIn } from "./second.js";
import { randomToken, sha256 } from "./secrets.js";

// Long enough is not enough: these are what a guesser tries first.
const ROWS = [
  "01234567890123456789",
  "98765432109876543210",
  "abcdefghijklmnopqrstuvwxyz",
  "qwertyuiopasdfghjklzxcvbnm",
  "1q2w3e4r5t6y7u8i9o0p",
];
function easy(password: string): boolean {
  const lower = password.toLowerCase();
  const word = lower
    .replaceAll("0", "o")
    .replaceAll("1", "i")
    .replaceAll("3", "e")
    .replace(/[@4]/g, "a")
    .replace(/[$5]/g, "s");
  return (
    new Set(lower).size < 5 ||
    ROWS.some((r) => r.includes(lower)) ||
    /^(my)?(password|passwort|qwerty|welcome|letmein|iloveyou|changeme|administrator|admin|lognity|secret|test)+[^a-z]*[a-z]?[^a-z]*$/.test(
      word,
    ) ||
    /^(password|qwerty|welcome|admin|lognity|changeme|iloveyou|letmein)[^a-z]*$/.test(lower)
  );
}
const password = z
  .string()
  .min(10, "use at least 10 characters")
  .max(200)
  .refine((p) => !easy(p), "this one is easy to guess, use a few unrelated words");
const email = z.email().max(200).toLowerCase();
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "is not valid");
const badInvite = () =>
  new Refused(404, "bad_invite", "This link was used already or has expired. Ask an admin for a new one.");

// Uses up an invitation and makes the user a member.
export async function joinBusiness(c: Client, inviteHash: Buffer, userId: number): Promise<number> {
  const {
    rows: [used],
  } = await c.query(
    "DELETE FROM invites WHERE token_hash = $1 AND role IS NOT NULL AND expires_at > now() RETURNING role, business_id",
    [inviteHash],
  );
  if (!used) throw badInvite();
  const { rowCount } = await c.query(
    "INSERT INTO members (user_id, business_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [userId, used.business_id, used.role],
  );
  if (!rowCount) throw new Refused(409, "already_member", "You are a member of this business already."); // undoes the DELETE too
  // An open password link was made by an admin of the user's old businesses.
  // It must not open the door to the new one.
  await c.query("DELETE FROM invites WHERE user_id = $1", [userId]);
  return Number(used.business_id);
}

// A new account for somebody who is not the first: in the business that invited them, or
// in a new one of their own. Null if the email has an account already.
export async function openAccount(
  c: Client,
  a: { email: string; hash: string | null; invite: Buffer | null; business: string },
  strangers: Strangers | null,
): Promise<number | null> {
  const { rows } = await c.query(
    "INSERT INTO users (email, password_hash) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id::float8 AS id",
    [a.email, a.hash],
  );
  if (!rows[0]) return null;
  const { id } = rows[0];
  if (a.invite) await joinBusiness(c, a.invite, id);
  else {
    if (strangers) {
      await c.query("SELECT pg_advisory_xact_lock(710004)"); // or many at once would all see room
      const { rows: today } = await c.query(
        "SELECT count(*)::int AS n FROM audit_log WHERE action = 'user.signup' AND at > now() - interval '1 day'",
      );
      if (today[0].n >= strangers.accountsPerDay)
        throw new Refused(429, "full_today", "Many people joined today. Please try again tomorrow.");
    }
    const {
      rows: [b],
    } = await c.query("INSERT INTO businesses (name, daily_jobs) VALUES ($1, $2) RETURNING id", [
      a.business,
      strangers?.jobsPerDay ?? null,
    ]);
    await c.query("INSERT INTO members (user_id, business_id, role) VALUES ($1, $2, 'admin')", [id, b.id]);
    await c.query(
      "INSERT INTO audit_log (user_id, email, business_id, action, target) VALUES ($1, $2, $3, 'user.signup', $4)",
      [id, a.email, b.id, a.business],
    );
  }
  return id;
}

export function accountRoutes(
  app: Express,
  pool: Pool,
  o: {
    person: RequestHandler;
    admin: RequestHandler[];
    attempts: RequestHandler[];
    secure: boolean;
    master: string;
    publicUrl: string;
    setupCode: string;
    signup: boolean;
    signupPassword: boolean;
    contact: string;
    strangers: Strangers | null;
    signIn: { id: string; name: string }[];
    mail: Mailer | null;
  },
): void {
  const { attempts } = o;
  const me = (res: Response) => res.locals.user as User;
  const mine = (res: Response) => (res.locals.business as Business).id;

  // The login page asks this, to know whether to offer the first account.
  app.get("/api/setup", async (_req, res) => {
    const { rows } = await pool.query("SELECT EXISTS (SELECT 1 FROM users) AS done");
    res.json({
      needsFirstAccount: !rows[0].done,
      signup: o.signup,
      signupPassword: o.signupPassword,
      signIn: o.signIn.map(({ id, name }) => ({ id, name })),
      email: !!o.mail,
      contact: o.contact,
    });
  });
  app.get("/api/invites/:token", attempts, async (req: Request, res: Response) => {
    const { rows } = await pool.query(
      `SELECT i.role, u.email, b.name AS business, (i.ends_second AND coalesce(u.second_on, false)) AS ends_second FROM invites i LEFT JOIN users u ON u.id = i.user_id
       LEFT JOIN businesses b ON b.id = i.business_id
       WHERE i.token_hash = $1 AND i.expires_at > now()`,
      [sha256(String(req.params.token))],
    );
    if (!rows[0]) throw badInvite();
    res.json(rows[0]);
  });

  app.post("/api/auth/register", attempts, async (req: Request, res: Response) => {
    const input = z
      .object({
        email,
        password,
        invite: token.optional(),
        business: z.string().trim().min(1).max(60).optional(),
        setup_code: z.string().max(200).default(""),
      })
      .parse(req.body);
    const hash = await hashPassword(input.password);
    const id = await inTransaction(pool, async (c) => {
      // One at a time, so that two first visitors cannot both become the owner.
      await c.query("SELECT pg_advisory_xact_lock(710003)");
      const first = !(await c.query("SELECT 1 FROM users LIMIT 1")).rowCount;
      if (!first) {
        if (!input.invite && !o.signup)
          throw new Refused(403, "invite_needed", "New accounts need an invitation from an admin.");
        if (!input.invite && !o.signupPassword)
          throw new Refused(403, "use_sign_in", "Create your account with one of the buttons instead.");
        const user = await openAccount(
          c,
          {
            email: input.email,
            hash,
            invite: input.invite ? sha256(input.invite) : null,
            business: input.business ?? "My business",
          },
          o.strangers,
        );
        if (user === null)
          throw new Refused(
            409,
            "email_taken",
            input.invite
              ? "This email already has an account. Log in with it to accept the invitation."
              : "This email already has an account. Log in with it instead.",
          );
        return user;
      }
      if (o.setupCode && !timingSafeEqual(sha256(input.setup_code), sha256(o.setupCode)))
        throw new Refused(
          403,
          "setup_code_needed",
          "The first account owns this server, so it needs the link that tools/setup.sh showed. It is also in the .env file.",
        );
      const { rows } = await c.query(
        "INSERT INTO users (email, password_hash, owner) VALUES ($1, $2, true) RETURNING id",
        [input.email, hash],
      );
      const user = Number(rows[0].id);
      const {
        rows: [home],
      } = await c.query("UPDATE businesses SET name = coalesce($1, name) WHERE home RETURNING id", [
        input.business ?? null,
      ]);
      await c.query("INSERT INTO members (user_id, business_id, role) VALUES ($1, $2, 'admin')", [
        user,
        home.id,
      ]);
      return user;
    });
    await startSession(pool, res, id, o.secure);
    rememberDevice(res, o.master, input.email, o.secure);
    res.status(201).json({ email: input.email });
  });
  // For somebody who has an account and gets invited to another business.
  app.post("/api/auth/accept", o.person, attempts, async (req: Request, res: Response) => {
    const { invite } = z.strictObject({ invite: token }).parse(req.body);
    res.json({ business: await inTransaction(pool, (c) => joinBusiness(c, sha256(invite), me(res).id)) });
  });

  app.post("/api/auth/login", attempts, async (req: Request, res: Response) => {
    const input = z.object({ email, password: z.string().max(200) }).parse(req.body);
    const user = await findUser(pool, input.email, input.password);
    if (!user) return void res.status(401).json({ error: "wrong email or password" });
    res.json((await letIn(pool, res, user.id, o)) ? { email: user.email } : { second: true });
  });
  app.post("/api/auth/logout", async (req, res) => {
    await endSession(pool, req, res);
    res.status(204).end();
  });

  app.post("/api/auth/password", o.person, attempts, async (req: Request, res: Response) => {
    const input = z.strictObject({ current: z.string().max(200), next: password }).parse(req.body);
    if (!(await findUser(pool, me(res).email, input.current)))
      throw new Refused(403, "wrong_password", "the current password is wrong");
    await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1", [
      me(res).id,
      await hashPassword(input.next),
    ]);
    await endOtherSessions(pool, req, me(res).id);
    await pool.query("DELETE FROM login_steps WHERE user_id = $1", [me(res).id]);
    await audit(pool, res, "user.password");
    o.mail?.tell(me(res).email, "Your password was changed");
    res.json({ ok: true });
  });
  app.post("/api/auth/reset", attempts, async (req: Request, res: Response) => {
    const input = z.strictObject({ token, password }).parse(req.body);
    const hash = await hashPassword(input.password);
    const id = await inTransaction(pool, async (c) => {
      const { rows } = await c.query(
        "DELETE FROM invites WHERE token_hash = $1 AND user_id IS NOT NULL AND expires_at > now() RETURNING user_id, ends_second",
        [sha256(input.token)],
      );
      if (!rows[0]) throw badInvite();
      await c.query("UPDATE users SET password_hash = $2 WHERE id = $1", [rows[0].user_id, hash]);
      await c.query("DELETE FROM sessions WHERE user_id = $1", [rows[0].user_id]);
      // Whoever got in before must be out now, also if they connected their own Google account.
      await c.query("DELETE FROM identities WHERE user_id = $1", [rows[0].user_id]);
      await c.query("DELETE FROM login_steps WHERE user_id = $1", [rows[0].user_id]);
      if (rows[0].ends_second) await endSecond(c, Number(rows[0].user_id));
      return Number(rows[0].user_id);
    });
    const {
      rows: [user],
    } = await pool.query("SELECT email FROM users WHERE id = $1", [id]);
    o.mail?.tell(user.email, "Your password was changed");
    res.json((await letIn(pool, res, id, o)) ? { ok: true } : { second: true });
  });
  // The answer is the same, and as fast, whether the account exists or not.
  app.post("/api/auth/forgot", attempts, async (req: Request, res: Response) => {
    const { mail } = o;
    if (!mail)
      throw new Refused(404, "not_set_up", "This server sends no emails. Ask an admin for a password link.");
    const input = z.strictObject({ email }).parse(req.body);
    res.status(202).json({ ok: true });
    try {
      const {
        rows: [user],
      } = await pool.query("SELECT id FROM users WHERE email = $1", [input.email]);
      if (!user) return;
      const secret = randomToken();
      // Only the newest one works. A link that an admin made stays, or strangers could cancel it.
      await pool.query("DELETE FROM invites WHERE user_id = $1 AND NOT ends_second", [user.id]);
      await pool.query(
        "INSERT INTO invites (token_hash, user_id, expires_at, ends_second) VALUES ($1, $2, now() + interval '1 hour', false)",
        [sha256(secret), user.id],
      );
      await mail.post(input.email, "Set a new password for Lognity", [
        "Somebody asked for a new password for this account. The link works once, for one hour:",
        link("reset", secret).url,
        "If it was not you, ignore this email. Your password stays as it is.",
      ]);
    } catch (err) {
      console.error("a password email was not prepared:", (err as Error).message); // the answer is out already
    }
  });

  const other = (req: Request, res: Response) => {
    const id = z.coerce.number().int().positive().parse(req.params.id);
    if (id === me(res).id) throw new Refused(400, "yourself", "you cannot do this to your own account");
    return id;
  };
  const noSuchUser = () => new Refused(404, "not_found", "no such user");
  const link = (path: string, secret: string) => ({ url: `${o.publicUrl}/${path}#${secret}` }); // after the #, so it never reaches a server log

  app.get("/api/admin/users", o.admin, async (_req: Request, res: Response) => {
    const { rows } = await pool.query(
      `SELECT u.id::float8 AS id, u.email, m.role, m.created_at FROM members m JOIN users u ON u.id = m.user_id
       WHERE m.business_id = $1 ORDER BY u.id LIMIT 200`,
      [mine(res)],
    );
    res.json({ users: rows });
  });
  app.post("/api/admin/invites", o.admin, async (req: Request, res: Response) => {
    const input = z.strictObject({ role: z.enum(ROLES), email: email.optional() }).parse(req.body);
    const { role } = input;
    if (input.email && !o.mail)
      throw new Refused(
        400,
        "not_set_up",
        "This server sends no emails. Make the link and send it yourself.",
      );
    const secret = randomToken();
    await pool.query("DELETE FROM invites WHERE expires_at < now()");
    await pool.query(
      "INSERT INTO invites (token_hash, role, business_id, expires_at) VALUES ($1, $2, $3, now() + interval '3 days')",
      [sha256(secret), role, mine(res)],
    );
    await audit(pool, res, "user.invite", input.email, { role });
    const { url } = link("join", secret);
    // If it cannot be sent, the person who invites still has the link.
    const sent =
      !!input.email &&
      (await o.mail!.post(input.email, "You are invited to Lognity", [
        `${me(res).email} invites you to work for ${plainName((res.locals.business as Business).name)} in Lognity. The link works once, for three days:`,
        url,
        "If you do not know this person, ignore this email.",
      ]));
    res.status(201).json({ url, sent });
  });

  // Whoever has a password link can become that user everywhere. So an admin may
  // make one only if they are admin of every business this user belongs to.
  app.post("/api/admin/users/:id/reset", o.admin, async (req: Request, res: Response) => {
    const id = other(req, res);
    const {
      rows: [user],
    } = await pool.query(
      `SELECT u.email, u.owner OR EXISTS (
         SELECT 1 FROM members x WHERE x.user_id = u.id AND NOT EXISTS (
           SELECT 1 FROM members a WHERE a.user_id = $3 AND a.business_id = x.business_id AND a.role = 'admin')) AS beyond
       FROM members m JOIN users u ON u.id = m.user_id WHERE m.business_id = $1 AND u.id = $2`,
      [mine(res), id, me(res).id],
    );
    if (!user) throw noSuchUser();
    if (user.beyond && !me(res).owner)
      throw new Refused(
        403,
        "owner_only",
        "Only the owner of this server can make a password link for this account.",
      );
    const secret = randomToken();
    await pool.query("DELETE FROM invites WHERE user_id = $1", [id]);
    await pool.query(
      "INSERT INTO invites (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '3 days')",
      [sha256(secret), id],
    );
    await audit(pool, res, "user.reset", user.email);
    res.status(201).json(link("reset", secret));
  });

  // Runs a change to the members and undoes it if no admin would be left.
  const change = async (res: Response, id: number, sql: string, more: unknown[] = []): Promise<string> =>
    inTransaction(pool, async (c) => {
      await c.query("SELECT 1 FROM businesses WHERE id = $1 FOR UPDATE", [mine(res)]); // one change at a time
      const { rowCount } = await c.query(sql, [mine(res), id, ...more]);
      if (!rowCount) throw noSuchUser();
      const { rowCount: admins } = await c.query(
        "SELECT 1 FROM members WHERE business_id = $1 AND role = 'admin' LIMIT 1",
        [mine(res)],
      );
      if (!admins) throw new Refused(409, "last_admin", "A business needs at least one admin.");
      return (await c.query("SELECT email FROM users WHERE id = $1", [id])).rows[0].email;
    });
  app.put("/api/admin/users/:id/role", o.admin, async (req: Request, res: Response) => {
    const { role } = z.strictObject({ role: z.enum(ROLES) }).parse(req.body);
    const who = await change(
      res,
      other(req, res),
      "UPDATE members SET role = $3 WHERE business_id = $1 AND user_id = $2",
      [role],
    );
    await audit(pool, res, "user.role", who, { role });
    res.json({ ok: true });
  });
  // Ends the membership. The account stays, because it may belong to other businesses too.
  app.delete("/api/admin/users/:id", o.admin, async (req: Request, res: Response) => {
    const who = await change(
      res,
      other(req, res),
      "DELETE FROM members WHERE business_id = $1 AND user_id = $2",
    );
    await audit(pool, res, "user.remove", who);
    res.json({ ok: true });
  });
}
