// Deletes the account of somebody who asks for it, or who does harm. A command and not a page,
// like owner-link: it reaches into every business, and only the server's owner can run it.
//   node dist/server.js delete-account someone@example.com          shows what would happen
//   node dist/server.js delete-account someone@example.com --yes    does it
import { inTransaction, type Pool } from "./db.js";

export interface Deletion {
  id: number;
  closed: string[]; // businesses in which nobody else works
  handed: { business: string; to: string }[]; // others that would have no admin left
  left: number; // businesses that go on as before
  inLog: number; // lines of the engine's log with this email. That log cannot change
}

export async function deleteAccount(pool: Pool, email: string, really: boolean): Promise<Deletion> {
  return inTransaction(pool, async (c) => {
    const {
      rows: [user],
    } = await c.query("SELECT id::float8 AS id, email, owner FROM users WHERE email = $1 FOR UPDATE", [
      email.trim().toLowerCase(),
    ]);
    if (!user) throw new Error("there is no account with this email");
    if (user.owner) throw new Error("this is the owner of the server, who cannot be deleted");

    // Locked, so nobody joins or leaves these businesses in the meantime.
    const { rows: businesses } = await c.query(
      `SELECT id, name FROM businesses WHERE id IN (SELECT business_id FROM members WHERE user_id = $1)
       ORDER BY id FOR UPDATE`,
      [user.id],
    );
    const result: Deletion = { id: user.id, closed: [], handed: [], left: 0, inLog: 0 };
    for (const b of businesses) {
      const { rows: others } = await c.query(
        `SELECT m.user_id, m.role, u.email FROM members m JOIN users u ON u.id = m.user_id
         WHERE m.business_id = $1 AND m.user_id <> $2
         ORDER BY array_position(ARRAY['admin', 'operator', 'viewer'], m.role), m.created_at, m.user_id`,
        [b.id, user.id],
      );
      const next = others[0];
      if (!next) {
        result.closed.push(b.name);
        // Or its keys, webhooks and links would go on working with nobody there.
        await c.query("UPDATE businesses SET disabled_at = coalesce(disabled_at, now()) WHERE id = $1", [
          b.id,
        ]);
        await c.query(
          "UPDATE api_keys SET revoked_at = now() WHERE business_id = $1 AND revoked_at IS NULL",
          [b.id],
        );
        await c.query("DELETE FROM webhook_endpoints WHERE business_id = $1", [b.id]);
        await c.query("DELETE FROM refund_links WHERE business_id = $1", [b.id]);
        await c.query("DELETE FROM invites WHERE business_id = $1", [b.id]);
      } else if (next.role === "admin") result.left++;
      else {
        result.handed.push({ business: b.name, to: next.email });
        await c.query("UPDATE members SET role = 'admin' WHERE business_id = $1 AND user_id = $2", [
          b.id,
          next.user_id,
        ]);
      }
    }
    result.inLog = (
      await c.query("SELECT count(*)::int AS n FROM events WHERE data->>'by' = $1", [user.email])
    ).rows[0].n;

    const name = `deleted account ${user.id}`;
    await c.query("UPDATE audit_log SET email = $2 WHERE email = $1", [user.email, name]);
    await c.query("UPDATE audit_log SET target = $2 WHERE target = $1", [user.email, name]);
    // Takes the logins, the connected GitHub, the codes and the memberships with it.
    await c.query("DELETE FROM users WHERE id = $1", [user.id]);
    await c.query(
      "INSERT INTO audit_log (email, action, target) VALUES ('command on the server', 'user.delete', $1)",
      [name],
    );
    if (!really) throw new Rehearsal(result);
    return result;
  }).catch((err) => {
    if (err instanceof Rehearsal) return err.result; // everything above was undone
    throw err;
  });
}
// The preview does the real thing and takes it back, so it cannot differ from it.
class Rehearsal extends Error {
  constructor(readonly result: Deletion) {
    super("only a rehearsal");
  }
}

export function describe(d: Deletion, really: boolean): string {
  const quoted = (names: string[]) => names.map((n) => JSON.stringify(n)).join(", ");
  return [
    really ? `Deleted account ${d.id}.` : `This would delete account ${d.id}. Nothing has changed yet.`,
    "",
    "Removed: the email, the password, the logins, a connected Google or GitHub, and the email in the audit log.",
    ...(d.closed.length
      ? [
          `Closed, because nobody else works there: ${quoted(d.closed)}, with its keys, webhooks and refund links.`,
        ]
      : []),
    ...d.handed.map((h) => `New admin of ${JSON.stringify(h.business)}: ${h.to}.`),
    ...(d.left ? [`Goes on as before: ${d.left} other business${d.left === 1 ? "" : "es"}.`] : []),
    "Kept: the jobs, because that record is what stops a second payment.",
    ...(d.inLog
      ? [
          `Also kept: the email in ${d.inLog} line${d.inLog === 1 ? "" : "s"} of the engine's log, which cannot change.`,
        ]
      : []),
    "Backups hold the old data until they are deleted.",
    ...(really ? [] : ["", "To do it, run the same command with --yes at the end."]),
  ].join("\n");
}
