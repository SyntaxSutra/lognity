import { argon2, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { NextFunction, Request, Response } from "express";
import type { Pool } from "./db.js";
import { Refused } from "./businesses.js";
import { randomToken, sha256 } from "./secrets.js";

// Argon2id with the settings OWASP recommends: 19 MiB, 2 passes, 1 lane.
const argon2Async = promisify(argon2) as (algorithm: string, options: object) => Promise<Buffer>;
const hash = (password: string, nonce: Buffer) =>
  argon2Async("argon2id", {
    message: password,
    nonce,
    parallelism: 1,
    tagLength: 32,
    memory: 19 * 1024,
    passes: 2,
  });
const COOKIE = "lognity_session";
const SESSION_DAYS = 7;

export const ROLES = ["viewer", "operator", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface User {
  id: number;
  email: string;
  owner: boolean; // runs the server that all businesses share
}
// The one business that a request is about, and what the user may do there.
export interface Business {
  id: number;
  name: string;
  home: boolean;
  role: Role;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `argon2id:${salt.toString("hex")}:${(await hash(password, salt)).toString("hex")}`;
}

async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [, salt = "", expected = ""] = stored.split(":");
  const actual = await hash(password, Buffer.from(salt, "hex"));
  return timingSafeEqual(actual, Buffer.from(expected, "hex"));
}

const toUser = (row: any): User => ({ id: Number(row.id), email: row.email, owner: row.owner });

// Checked when the email is unknown, so both cases take the same time.
const decoy = hashPassword(randomBytes(16).toString("hex"));

export async function findUser(pool: Pool, email: string, password: string): Promise<User | null> {
  const { rows } = await pool.query("SELECT id, email, owner, password_hash FROM users WHERE email = $1", [
    email,
  ]);
  const ok = await passwordMatches(password, rows[0]?.password_hash ?? (await decoy));
  return rows[0] && ok ? toUser(rows[0]) : null;
}

export async function startSession(
  pool: Pool,
  res: Response,
  userId: number,
  secure: boolean,
): Promise<void> {
  const token = randomToken();
  await pool.query("DELETE FROM sessions WHERE expires_at < now()");
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
    [sha256(token), userId, SESSION_DAYS],
  );
  // httpOnly: scripts cannot read it. sameSite strict: other sites cannot use it.
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure,
    maxAge: SESSION_DAYS * 86_400_000,
  });
}

export function readCookie(req: Request, wanted: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === wanted && value) return value;
  }
  return null;
}
const readToken = (req: Request) => readCookie(req, COOKIE);

// Says only "this browser logged in to this account before". It opens nothing:
// it just keeps the guesses of strangers from locking that browser out.
const DEVICE = "lognity_device";
const deviceMark = (master: string, email: string) =>
  createHmac("sha256", master).update(`device:${email}`).digest("base64url");
export function rememberDevice(res: Response, master: string, email: string, secure: boolean): void {
  res.cookie(DEVICE, deviceMark(master, email), {
    httpOnly: true,
    sameSite: "strict",
    secure,
    path: "/api/auth",
    maxAge: 365 * 86_400_000,
  });
}
export function knowsDevice(req: Request, master: string, email: string): boolean {
  return timingSafeEqual(sha256(readCookie(req, DEVICE) ?? ""), sha256(deviceMark(master, email)));
}

export async function endSession(pool: Pool, req: Request, res: Response): Promise<void> {
  const token = readToken(req);
  if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);
  res.clearCookie(COOKIE);
}

export async function endOtherSessions(pool: Pool, req: Request, userId: number): Promise<void> {
  await pool.query("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [
    userId,
    sha256(readToken(req) ?? ""),
  ]);
}

export function requireUser(pool: Pool) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = readToken(req);
    if (token) {
      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.owner FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [sha256(token)],
      );
      if (rows[0]) {
        res.locals.user = toUser(rows[0]);
        return next();
      }
    }
    res.status(401).json({ error: "please log in" });
  };
}

export const BUSINESS_HEADER = "Lognity-Business";

// Use after requireUser. Everything behind this reads res.locals.business, and
// that is set only here, from the list of members. Nothing takes a business ID
// from the address or the body.
export function requireBusiness(pool: Pool) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const wanted = req.get(BUSINESS_HEADER) ?? null;
    if (wanted !== null && !/^\d{1,15}$/.test(wanted))
      throw new Refused(400, "which_business", "this is not a business ID");
    const { rows } = await pool.query(
      `SELECT b.id::float8 AS id, b.name, b.home, m.role FROM members m JOIN businesses b ON b.id = m.business_id
       WHERE m.user_id = $1 AND ($2::bigint IS NULL OR b.id = $2) ORDER BY b.id LIMIT 2`,
      [(res.locals.user as User).id, wanted],
    );
    // The same answer for a business that does not exist.
    if (!rows[0]) throw new Refused(403, "not_member", "You are not a member of this business.");
    if (rows[1])
      throw new Refused(
        400,
        "which_business",
        `You work for more than one business. Send its ID in the ${BUSINESS_HEADER} header.`,
      );
    res.locals.business = rows[0] as Business;
    next();
  };
}

export function requireOwner(_req: Request, res: Response, next: NextFunction) {
  if (!(res.locals.user as User).owner)
    throw new Refused(
      403,
      "owner_only",
      "Only the owner of this server can do this, because it affects every business.",
    );
  next();
}

// Use after requireBusiness. A higher role includes the lower ones.
export function requireRole(role: Role) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const { role: mine } = res.locals.business as Business;
    if (ROLES.indexOf(mine) >= ROLES.indexOf(role)) return next();
    res.status(403).json({ error: `this needs the ${role} role, you are ${mine}` });
  };
}
