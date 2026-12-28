// The second step at the login: a six-digit code from an app (TOTP, RFC 6238).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { audit } from "./audit.js";
import { endOtherSessions, findUser, readCookie, rememberDevice, startSession, type User } from "./auth.js";
import { Refused } from "./businesses.js";
import { inTransaction, type Client, type Pool } from "./db.js";
import type { Mailer } from "./mail.js";
import { randomToken, sha256 } from "./secrets.js";

const COOKIE = "lognity_step";
const MINUTES = 10;
const WRONG = 10; // per account in 15 minutes, from all addresses together

const LETTERS = "abcdefghijklmnopqrstuvwxyz234567";
export function base32(bytes: Buffer): string {
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((five) => LETTERS[parseInt(five.padEnd(5, "0"), 2)]).join("");
}
export const appKey = (master: string, nonce: string) =>
  createHmac("sha256", master).update(`second:${nonce}`).digest().subarray(0, 20);
export const stepAt = (ms = Date.now()) => Math.floor(ms / 30_000);
export function codeFor(key: Buffer, step: number): string {
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(count).digest(); // SHA-1, because every app knows it
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
// Phones are a little early or late, so the neighbours count too. Never one used before.
function matching(key: Buffer, code: string, last: number): number | null {
  const now = stepAt();
  for (const step of [now, now - 1, now + 1])
    if (step > last && timingSafeEqual(Buffer.from(codeFor(key, step)), Buffer.from(code))) return step;
  return null;
}

const Code = z
  .string()
  .max(40)
  .transform((s) => s.toLowerCase().replace(/[\s-]/g, ""))
  .pipe(z.string().regex(/^(\d{6}|[a-z2-7]{16})$/, "is six digits, or one of your recovery codes"));

// Does not throw for a wrong code: that would also undo the counting.
async function check(
  pool: Pool,
  master: string,
  userId: number,
  code: string,
): Promise<"right" | "wrong" | "locked"> {
  return inTransaction(pool, async (c) => {
    const {
      rows: [u],
    } = await c.query(
      `SELECT second_nonce AS nonce, second_last::float8 AS last,
              CASE WHEN second_wrong_since > now() - interval '15 minutes' THEN second_wrong ELSE 0 END AS wrong
       FROM users WHERE id = $1 AND second_on FOR UPDATE`,
      [userId],
    ); // one guess at a time
    if (!u) return "wrong";
    if (u.wrong >= WRONG) return "locked";
    const step = code.length === 6 ? matching(appKey(master, u.nonce), code, u.last) : null;
    const right =
      step !== null ||
      (code.length === 16 &&
        !!(
          await c.query("DELETE FROM recovery_codes WHERE code_hash = $1 AND user_id = $2", [
            sha256(code),
            userId,
          ])
        ).rowCount);
    if (right)
      await c.query(
        "UPDATE users SET second_last = greatest(second_last, $2), second_wrong = 0 WHERE id = $1",
        [userId, step ?? 0],
      );
    else
      await c.query(
        "UPDATE users SET second_wrong = $2::int + 1, second_wrong_since = CASE WHEN $2::int = 0 THEN now() ELSE second_wrong_since END WHERE id = $1",
        [userId, u.wrong],
      );
    return right ? "right" : "wrong";
  });
}
const demand = async (...args: Parameters<typeof check>) => {
  const answer = await check(...args);
  if (answer === "locked")
    throw new Refused(429, "too_many_codes", "Too many wrong codes. Wait 15 minutes, then try again.");
  if (answer === "wrong")
    throw new Refused(
      403,
      "wrong_code",
      "This code is wrong or was used already. Wait for the next one in your app.",
    );
};

export async function endSecond(c: Client | Pool, userId: number): Promise<void> {
  await c.query("UPDATE users SET second_on = false, second_nonce = NULL, second_wrong = 0 WHERE id = $1", [
    userId,
  ]);
  await c.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
}

// Every way to log in ends here. True: the person is in. False: the code is still missing.
export async function letIn(
  pool: Pool,
  res: Response,
  userId: number,
  o: { secure: boolean; master: string },
): Promise<boolean> {
  const {
    rows: [u],
  } = await pool.query("SELECT email, second_on FROM users WHERE id = $1", [userId]);
  if (u.second_on) {
    const token = randomToken();
    await pool.query("DELETE FROM login_steps WHERE expires_at < now()");
    await pool.query(
      "INSERT INTO login_steps (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))",
      [sha256(token), userId, MINUTES],
    );
    res.cookie(COOKIE, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: o.secure,
      path: "/api/auth",
      maxAge: MINUTES * 60_000,
    });
    return false;
  }
  await startSession(pool, res, userId, o.secure);
  rememberDevice(res, o.master, u.email, o.secure);
  return true;
}

export function secondRoutes(
  app: Express,
  pool: Pool,
  o: {
    person: RequestHandler;
    attempts: RequestHandler[];
    secure: boolean;
    master: string;
    mail: Mailer | null;
  },
): void {
  const me = (res: Response) => res.locals.user as User;
  const Only = z.strictObject({ code: Code });

  app.post("/api/auth/second", o.attempts, async (req: Request, res: Response) => {
    const { code } = Only.parse(req.body);
    const token = sha256(readCookie(req, COOKIE) ?? "");
    const {
      rows: [step],
    } = await pool.query(
      "SELECT s.user_id::float8 AS id, u.email FROM login_steps s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()",
      [token],
    );
    if (!step) throw new Refused(401, "start_again", "That took too long. Log in with your password again.");
    await demand(pool, o.master, step.id, code);
    // Works once. A new password in the meantime has removed it.
    if (!(await pool.query("DELETE FROM login_steps WHERE token_hash = $1", [token])).rowCount)
      throw new Refused(401, "start_again", "Log in with your password again.");
    res.clearCookie(COOKIE, { path: "/api/auth" });
    await startSession(pool, res, step.id, o.secure);
    rememberDevice(res, o.master, step.email, o.secure);
    res.json({ email: step.email });
  });

  app.post("/api/auth/second/start", o.person, o.attempts, async (req: Request, res: Response) => {
    const { password } = z.strictObject({ password: z.string().max(200).default("") }).parse(req.body ?? {});
    const {
      rows: [user],
    } = await pool.query("SELECT password_hash IS NOT NULL AS password FROM users WHERE id = $1", [
      me(res).id,
    ]);
    if (user.password && !(await findUser(pool, me(res).email, password)))
      throw new Refused(403, "wrong_password", "the password is wrong");
    const nonce = randomToken();
    if (
      !(
        await pool.query("UPDATE users SET second_nonce = $2 WHERE id = $1 AND NOT second_on", [
          me(res).id,
          nonce,
        ])
      ).rowCount
    )
      throw new Refused(409, "on_already", "It is on already.");
    const key = base32(appKey(o.master, nonce)).toUpperCase();
    res.json({
      key,
      uri: `otpauth://totp/Lognity:${encodeURIComponent(me(res).email)}?secret=${key}&issuer=Lognity`,
    });
  });

  const newCodes = async (c: Client, userId: number) => {
    const codes = Array.from({ length: 8 }, () => base32(randomBytes(10)));
    await c.query("DELETE FROM recovery_codes WHERE user_id = $1", [userId]);
    await c.query("INSERT INTO recovery_codes (code_hash, user_id) SELECT h, $2 FROM unnest($1::bytea[]) h", [
      codes.map(sha256),
      userId,
    ]);
    return codes.map((code) => code.match(/.{4}/g)!.join("-"));
  };
  // On only after the app has shown that it knows the key. Otherwise a typo locks you out.
  app.post("/api/auth/second/confirm", o.person, o.attempts, async (req: Request, res: Response) => {
    const { code } = Only.parse(req.body);
    const codes = await inTransaction(pool, async (c) => {
      const {
        rows: [u],
      } = await c.query(
        "SELECT second_nonce AS nonce FROM users WHERE id = $1 AND NOT second_on FOR UPDATE",
        [me(res).id],
      );
      if (!u?.nonce) throw new Refused(409, "start_again", "Start again with the picture for your app.");
      const step = code.length === 6 ? matching(appKey(o.master, u.nonce), code, 0) : null;
      if (step === null)
        throw new Refused(
          403,
          "wrong_code",
          "This code is wrong. Check that the clock of your phone is right.",
        );
      await c.query("UPDATE users SET second_on = true, second_last = $2, second_wrong = 0 WHERE id = $1", [
        me(res).id,
        step,
      ]);
      return newCodes(c, me(res).id);
    });
    await endOtherSessions(pool, req, me(res).id);
    await audit(pool, res, "user.second_on");
    res.json({ codes });
  });
  app.post("/api/auth/second/codes", o.person, o.attempts, async (req: Request, res: Response) => {
    await demand(pool, o.master, me(res).id, Only.parse(req.body).code);
    const codes = await inTransaction(pool, (c) => newCodes(c, me(res).id));
    await audit(pool, res, "user.second_codes");
    res.json({ codes });
  });
  app.post("/api/auth/second/off", o.person, o.attempts, async (req: Request, res: Response) => {
    await demand(pool, o.master, me(res).id, Only.parse(req.body).code);
    await inTransaction(pool, (c) => endSecond(c, me(res).id));
    await audit(pool, res, "user.second_off");
    o.mail?.tell(me(res).email, "The second step of your login was turned off");
    res.json({ ok: true });
  });
}
