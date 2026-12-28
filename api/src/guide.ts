// What the Home screen needs to help people: which part is broken, whether
// failures rise, and how far the setup is.
import type { Express, Request, RequestHandler, Response } from "express";
import type { Business } from "./auth.js";
import type { Pool } from "./db.js";
import type { EngineClient, ProviderClient } from "./engine.js";
import { SAMPLE_KEYS } from "./samples.js";

const ALERT_MINUTES = 15;
const ALERT_FROM = 3;

const answers = (work: Promise<unknown>): Promise<boolean> =>
  Promise.race([
    work.then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((r) => setTimeout(r, 2000, false).unref()),
  ]);

export async function failureAlert(pool: Pool, business: number) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS failed, mode() WITHIN GROUP (ORDER BY ARRAY[j.last_error, j.type]) AS cause
     FROM jobs j WHERE j.state = 'DEAD' AND j.updated_at > now() - make_interval(mins => $1) AND NOT j.test
       AND j.business_id = $2`,
    [ALERT_MINUTES, business],
  );
  const { failed, cause } = rows[0];
  return failed >= ALERT_FROM ? { failed, error: cause[0], type: cause[1], minutes: ALERT_MINUTES } : null;
}

export function guideRoutes(
  app: Express,
  pool: Pool,
  engine: EngineClient,
  provider: ProviderClient,
  auth: RequestHandler[],
): void {
  // Open to everybody, because nobody can log in while the database is down.
  // It says only which part answers.
  app.get("/api/health", async (_req: Request, res: Response) => {
    const [database, engineUp, payments] = await Promise.all([
      answers(pool.query("SELECT 1")),
      answers(engine.health()),
      answers(provider.behaviour().then((b) => b.available || Promise.reject())),
    ]);
    const parts = { website: true, database, engine: engineUp, payments };
    res.json({ ok: Object.values(parts).every(Boolean), parts });
  });

  app.get("/api/checklist", auth, async (_req: Request, res: Response) => {
    const { rows } = await pool.query(
      `SELECT EXISTS (SELECT 1 FROM jobs WHERE business_id = $2 AND state = 'DONE' AND NOT starts_with(key, $1)) AS refund,
              EXISTS (SELECT 1 FROM audit_log WHERE business_id = $2 AND action = 'lab.run' AND target NOT IN ('plain', 'double_click')) AS crash,
              EXISTS (SELECT 1 FROM api_keys WHERE business_id = $2 AND revoked_at IS NULL) AS key,
              EXISTS (SELECT 1 FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE e.business_id = $2 AND d.state = 'delivered') AS webhook,
              EXISTS (SELECT 1 FROM api_keys WHERE business_id = $2 AND last_used_at IS NOT NULL) AS call`,
      [SAMPLE_KEYS, (res.locals.business as Business).id],
    );
    res.json(rows[0]);
  });
}
