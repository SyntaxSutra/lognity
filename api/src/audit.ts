import type { Response } from "express";
import type { Business, User } from "./auth.js";
import type { Pool } from "./db.js";

// Routes for the whole server have no business. Only the owner sees their entries.
export async function audit(pool: Pool, res: Response, action: string, target?: string, detail?: object) {
  const user = res.locals.user as User;
  const business = res.locals.business as Business | undefined;
  await pool.query(
    "INSERT INTO audit_log (user_id, email, business_id, action, target, detail) VALUES ($1, $2, $3, $4, $5, $6)",
    [user.id, user.email, business?.id ?? null, action, target ?? null, detail ?? null],
  );
}
