// Removes what nobody needs any more. Never a job: the engine's record that it paid is what
// stops a late retry from paying again.
import type { Pool } from "./db.js";

export const LINK_DAYS = 90;
export async function tidy(pool: Pool): Promise<number> {
  let gone = 0;
  for (const table of ["sessions", "invites", "sign_ins", "login_steps"])
    gone += (await pool.query(`DELETE FROM ${table} WHERE expires_at < now()`)).rowCount ?? 0;
  // The refund itself stays. Only the customer's link to it, and the reason they gave there, go.
  gone +=
    (
      await pool.query(
        "DELETE FROM refund_links WHERE greatest(expires_at, claimed_at) < now() - make_interval(days => $1)",
        [LINK_DAYS],
      )
    ).rowCount ?? 0;
  // Two days, though the limit counts one. After that the key is known from the job itself.
  gone += (await pool.query("DELETE FROM job_slots WHERE at < now() - interval '2 days'")).rowCount ?? 0;
  return gone;
}
export function tidyOften(pool: Pool, everyMs = 6 * 3_600_000): () => void {
  const run = () =>
    void tidy(pool).catch((err: Error) =>
      console.error("clearing old data failed, will retry:", err.message),
    );
  run();
  const timer = setInterval(run, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
