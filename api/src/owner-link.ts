import type { Pool } from "./db.js";
import { inTransaction } from "./db.js";
import { randomToken, sha256 } from "./secrets.js";

// The way back in for the owner, for whom no admin can make a link. It is a command
// and not a page: whoever can run it on the server can read the database anyway.
//   node dist/server.js owner-link
export async function ownerLink(
  pool: Pool,
  publicUrl: string,
): Promise<{ email: string; url: string } | null> {
  const secret = randomToken();
  return inTransaction(pool, async (c) => {
    const {
      rows: [owner],
    } = await c.query("SELECT id, email FROM users WHERE owner ORDER BY id LIMIT 1 FOR UPDATE");
    if (!owner) return null;
    await c.query("DELETE FROM invites WHERE user_id = $1", [owner.id]); // only the newest link works
    await c.query(
      "INSERT INTO invites (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')",
      [sha256(secret), owner.id],
    );
    await c.query(
      "INSERT INTO audit_log (email, action, target) VALUES ('command on the server', 'user.reset', $1)",
      [owner.email],
    );
    return { email: owner.email, url: `${publicUrl}/reset#${secret}` };
  });
}
