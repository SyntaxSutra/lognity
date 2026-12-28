import type { NextFunction, Request, Response } from "express";
import { inTransaction, type Pool } from "./db.js";
import { EngineUnavailable, type Answer, type EngineClient } from "./engine.js";
import { movesMoney, type Payload } from "./job.js";
import { randomToken, sha256 } from "./secrets.js";

// Whoever holds an API key, which belongs to one business.
export interface Client {
  id: number; // of the business
  name: string;
  home: boolean;
  keyId: number;
  canWrite: boolean;
}

// A refusal that the caller can act on.
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function createKey(pool: Pool, businessId: number, name: string, canWrite: boolean) {
  const key = `lgn_${randomToken()}`;
  const { rows } = await pool.query(
    `INSERT INTO api_keys (business_id, name, start, secret_hash, can_write) VALUES ($1, $2, $3, $4, $5)
     RETURNING id::float8 AS id`,
    [businessId, name, key.slice(0, 10), sha256(key), canWrite],
  );
  return { id: rows[0].id as number, key }; // the only time the key itself is shown
}

export function requireKey(pool: Pool) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = /^Bearer (lgn_[A-Za-z0-9_-]{43})$/.exec(req.get("Authorization") ?? "")?.[1];
    const { rows } = key
      ? await pool.query(
          `SELECT b.id, b.name, b.home, k.id AS key_id, k.can_write, k.last_used_at < now() - interval '1 minute' AS stale,
                  k.last_used_at IS NULL AS unused
           FROM api_keys k JOIN businesses b ON b.id = k.business_id
           WHERE k.secret_hash = $1 AND k.revoked_at IS NULL AND b.disabled_at IS NULL`,
          [sha256(key)],
        )
      : { rows: [] };
    const row = rows[0];
    if (!row) throw new Refused(401, "bad_key", "send a valid API key: Authorization: Bearer lgn_...");
    if (row.stale || row.unused)
      await pool.query("UPDATE api_keys SET last_used_at = now() WHERE id = $1", [row.key_id]);
    res.locals.client = {
      id: Number(row.id),
      name: row.name,
      home: row.home,
      keyId: Number(row.key_id),
      canWrite: row.can_write,
    } satisfies Client;
    next();
  };
}
export function requireWrite(_req: Request, res: Response, next: NextFunction) {
  if (!(res.locals.client as Client).canWrite)
    throw new Refused(403, "read_only_key", "this API key can only read");
  next();
}

// The engine has one list of keys for everybody, so each key starts with its owner.
export const clientKey = (businessId: number, key: string) => `p${businessId}:${key}`;
export const dashboardKey = (businessId: number, userId: number, key: string) =>
  `b${businessId}u${userId}:${key}`;

// Which business a job in the engine belongs to. The log says platform_id, and
// that name stays, because a log can be read for years. A job without one is
// from before there were businesses.
export const isOwn = (job: any, business: { id: number; home: boolean }): boolean =>
  job.payload.platform_id === undefined ? business.home : job.payload.platform_id === business.id;

// Counts a new job of a business that a stranger opened. False: there is nothing to count.
// A key that is known always passes. Whoever asks again must hear what became of the job.
async function takeSlot(pool: Pool, businessId: number, key: string): Promise<boolean> {
  const limit = "SELECT daily_jobs AS most FROM businesses WHERE id = $1";
  if (!(await pool.query(limit, [businessId])).rows[0]?.most) return false;
  return inTransaction(pool, async (c) => {
    const { most } = (await c.query(`${limit} FOR UPDATE`, [businessId])).rows[0]; // one at a time
    const known = await c.query(
      "SELECT 1 FROM job_slots WHERE key = $1 UNION ALL SELECT 1 FROM jobs WHERE key = $1",
      [key],
    );
    if (known.rowCount) return false;
    const { rowCount } = await c.query(
      `INSERT INTO job_slots (key, business_id) SELECT $1, $2
       WHERE (SELECT count(*) FROM job_slots WHERE business_id = $2 AND at > now() - interval '1 day') < $3`,
      [key, businessId, most],
    );
    if (!rowCount)
      throw new Refused(
        422,
        "daily_jobs",
        `this business has sent its ${most} jobs for one day, so this one was not accepted`,
      );
    return true;
  });
}

// Checks the business's limits, then hands the job to the engine.
export async function submitJob(
  pool: Pool,
  engine: EngineClient,
  businessId: number,
  key: string, // from clientKey() or dashboardKey()
  job: Payload,
  { orderTotal, userId }: { orderTotal?: number; userId?: number } = {},
): Promise<Answer> {
  const { type = "refund", order_id, currency, amount_cents } = job;
  const slot = await takeSlot(pool, businessId, key);
  const giveBack = async () =>
    void (slot && (await pool.query("DELETE FROM job_slots WHERE key = $1", [key])));
  const limited = movesMoney(type); // the limits below are about money
  const fresh =
    limited &&
    (await inTransaction(pool, async (c) => {
      // The lock makes requests of one business wait for each other here, so two
      // of them cannot both use the last bit of a limit.
      const {
        rows: [p],
      } = await c.query(
        "SELECT daily_limit_cents::float8 AS daily FROM businesses WHERE id = $1 FOR UPDATE",
        [businessId],
      );
      const {
        rows: [old],
      } = await c.query(
        "SELECT type, order_id, currency, amount_cents::float8 AS amount FROM reservations WHERE key = $1",
        [key],
      );
      if (old) {
        // Compare here too. The engine may never have seen the first request.
        if (
          old.type !== type ||
          old.order_id !== order_id ||
          old.currency !== currency ||
          old.amount !== amount_cents
        )
          throw new Refused(409, "key_reused", "this Idempotency-Key was already used with different data");
        return false;
      }
      const {
        rows: [sums],
      } = await c.query(
        `SELECT coalesce(sum(amount_cents) FILTER (WHERE at > now() - interval '1 day' AND currency = $2), 0)::float8 AS day,
              coalesce(sum(amount_cents) FILTER (WHERE order_id = $3 AND currency = $2 AND type = $4), 0)::float8 AS "order"
       FROM reservations WHERE business_id = $1 AND NOT released AND (at > now() - interval '1 day' OR order_id = $3)`,
        [businessId, currency, order_id, type],
      );
      if (orderTotal !== undefined && sums.order + amount_cents! > orderTotal)
        throw new Refused(
          422,
          "over_order_total",
          `order ${order_id} would be ${type === "refund" ? "refunded more than it cost" : "paid more than it costs"} (${sums.order} of ${orderTotal} is already ${type === "refund" ? "refunded" : "paid"})`,
        );
      if (p.daily !== null && sums.day + amount_cents! > p.daily)
        throw new Refused(422, "daily_limit", "this would pass the daily limit of this business");
      await c.query(
        "INSERT INTO reservations (key, business_id, order_id, currency, amount_cents, type) VALUES ($1, $2, $3, $4, $5, $6)",
        [key, businessId, order_id, currency, amount_cents, type],
      );
      return true;
    }).catch(async (err) => {
      await giveBack();
      throw err;
    }));
  // If no clear answer comes, the reservation stays: the job may have been accepted.
  const answer = await engine.submit(key, {
    ...job,
    ...(userId !== undefined && { user_id: userId }),
    platform_id: businessId,
  });
  const refused = (answer.status >= 400 && answer.status < 500) || answer.status === 507;
  if (refused) await giveBack();
  if (refused && fresh) await pool.query("DELETE FROM reservations WHERE key = $1", [key]);
  if (answer.status < 400 && limited && !fresh)
    await pool.query(
      `INSERT INTO reservations (key, business_id, order_id, currency, amount_cents, type) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [key, businessId, order_id, currency, amount_cents, type],
    );
  return answer;
}

export function accepted(answer: Answer): any {
  if (answer.status < 400) return answer.body;
  if (answer.status === 409) throw new Refused(409, "key_reused", answer.body.error);
  if (answer.status >= 500) throw new EngineUnavailable(answer.body.error);
  throw new Refused(answer.status, "refused", answer.body.error);
}
