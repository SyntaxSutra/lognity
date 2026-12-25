import { createHash, createHmac, randomBytes } from "node:crypto";
import type { Pool } from "./db.js";

export const sha256 = (s: string) => createHash("sha256").update(s).digest();
export const randomToken = () => randomBytes(32).toString("base64url");

// Production needs LOGNITY_SECRET. A demo makes one and keeps it in the database.
export async function masterSecret(pool: Pool, configured: string): Promise<string> {
  if (configured) return configured;
  await pool.query("INSERT INTO demo_secret (value) VALUES ($1) ON CONFLICT DO NOTHING", [randomToken()]);
  return (await pool.query("SELECT value FROM demo_secret")).rows[0].value;
}

// Derived, so a stolen copy of the database does not contain it.
export const webhookSecret = (master: string, endpointId: number, version: number) =>
  "whsec_" + createHmac("sha256", master).update(`webhook:${endpointId}:${version}`).digest("base64url");

export function signature(secret: string, body: string, at = Math.floor(Date.now() / 1000)): string {
  return `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;
}
