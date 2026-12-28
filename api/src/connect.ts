// Keys, webhooks and limits of the business that the request is about. Admins only.
import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { audit } from "./audit.js";
import type { Business, User } from "./auth.js";
import { inTransaction, type Pool } from "./db.js";
import { createLink, LinkInput } from "./links.js";
import { createKey, Refused } from "./businesses.js";
import { webhookSecret } from "./secrets.js";
import { urlProblem } from "./webhooks.js";

const BusinessInput = z.strictObject({
  name: z.string().trim().min(1).max(60),
  brand_color: z
    .string()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, "use a colour such as #0f3d2e")
    .default("#0f3d2e"),
  allowed_origins: z
    .array(
      z
        .string()
        .regex(
          /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/,
          "use addresses such as https://shop.example, without a path",
        ),
    )
    .max(20)
    .default([]),
  daily_limit_cents: z.int().min(1).max(100_000_000_000).nullable().default(null),
});
const MAX_ENDPOINTS = 10;

export function connectRoutes(
  app: Express,
  pool: Pool,
  o: {
    admin: RequestHandler[];
    owner: RequestHandler[];
    master: string;
    localWebhooks: boolean;
    publicUrl: string;
  },
): void {
  const num = (v: unknown) => z.coerce.number().int().positive().parse(v);
  const missing = () => new Refused(404, "not_found", "not found");
  const mine = (res: Response) => (res.locals.business as Business).id;
  const base = "/api/business"; // no ID here, so there is none to get wrong

  app.post("/api/businesses", o.owner, async (req: Request, res: Response) => {
    const { name } = z.strictObject({ name: BusinessInput.shape.name }).parse(req.body);
    const id = await inTransaction(pool, async (c) => {
      const { rows } = await c.query("INSERT INTO businesses (name) VALUES ($1) RETURNING id::float8 AS id", [
        name,
      ]);
      await c.query("INSERT INTO members (user_id, business_id, role) VALUES ($1, $2, 'admin')", [
        (res.locals.user as User).id,
        rows[0].id,
      ]);
      return rows[0].id as number;
    });
    await audit(pool, res, "business.create", name);
    res.status(201).json({ id, name });
  });
  app.get(base, o.admin, async (req: Request, res: Response) => {
    const id = mine(res);
    const [business, keys, endpoints, deliveries, spent] = await Promise.all([
      pool.query(
        "SELECT id::float8 AS id, name, brand_color, allowed_origins, daily_limit_cents::float8 AS daily_limit_cents, disabled_at FROM businesses WHERE id = $1",
        [id],
      ),
      pool.query(
        "SELECT id::float8 AS id, name, start, can_write, created_at, last_used_at, revoked_at FROM api_keys WHERE business_id = $1 ORDER BY revoked_at IS NOT NULL, id DESC LIMIT 50",
        [id],
      ),
      pool.query(
        "SELECT id::float8 AS id, url, secret_version, created_at FROM webhook_endpoints WHERE business_id = $1 ORDER BY id",
        [id],
      ),
      pool.query(
        `SELECT d.id::float8 AS id, d.type, d.state, d.attempts, d.next_at, d.last_status, d.last_error, d.created_at, d.body, e.url
         FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id = d.endpoint_id WHERE e.business_id = $1 ORDER BY d.id DESC LIMIT 40`,
        [id],
      ),
      pool.query(
        `SELECT currency, sum(amount_cents)::float8 AS cents FROM reservations
         WHERE business_id = $1 AND NOT released AND at > now() - interval '1 day' GROUP BY currency ORDER BY 2 DESC`,
        [id],
      ),
    ]);
    res.json({
      business: business.rows[0],
      keys: keys.rows,
      webhooks: endpoints.rows.map(({ secret_version, ...e }) => ({
        ...e,
        secret: webhookSecret(o.master, e.id, secret_version),
      })),
      deliveries: deliveries.rows,
      spent: spent.rows,
    });
  });
  app.put(base, o.admin, async (req: Request, res: Response) => {
    const p = BusinessInput.parse(req.body);
    await pool.query(
      "UPDATE businesses SET name = $2, brand_color = $3, allowed_origins = $4, daily_limit_cents = $5 WHERE id = $1",
      [mine(res), p.name, p.brand_color, p.allowed_origins, p.daily_limit_cents],
    );
    await audit(pool, res, "business.change", p.name, p);
    res.json({ ok: true });
  });
  for (const on of [true, false])
    app.post(`${base}/${on ? "enable" : "disable"}`, o.admin, async (req: Request, res: Response) => {
      const { rows } = await pool.query(
        `UPDATE businesses SET disabled_at = ${on ? "NULL" : "now()"} WHERE id = $1 RETURNING name`,
        [mine(res)],
      );
      await audit(pool, res, on ? "business.enable" : "business.disable", rows[0].name);
      res.json({ ok: true });
    });

  app.post(`${base}/keys`, o.admin, async (req: Request, res: Response) => {
    const input = z
      .strictObject({ name: z.string().trim().min(1).max(60), can_write: z.boolean() })
      .parse(req.body);
    const made = await createKey(pool, mine(res), input.name, input.can_write);
    await audit(pool, res, "key.create", input.name);
    res.status(201).json(made);
  });
  app.delete(`${base}/keys/:key`, o.admin, async (req: Request, res: Response) => {
    const { rows } = await pool.query(
      "UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND business_id = $2 AND revoked_at IS NULL RETURNING name",
      [num(req.params.key), mine(res)],
    );
    if (!rows[0]) throw missing();
    await audit(pool, res, "key.revoke", rows[0].name);
    res.json({ ok: true });
  });

  app.post(`${base}/webhooks`, o.admin, async (req: Request, res: Response) => {
    const { url } = z.strictObject({ url: z.string().trim().max(500) }).parse(req.body);
    const problem = urlProblem(url, o.localWebhooks);
    if (problem) throw new Refused(400, "bad_url", problem);
    const id = mine(res);
    const { rows } = await pool.query(
      `INSERT INTO webhook_endpoints (business_id, url)
       SELECT $1, $2 WHERE (SELECT count(*) FROM webhook_endpoints WHERE business_id = $1) < ${MAX_ENDPOINTS} RETURNING id::float8 AS id`,
      [id, url],
    );
    if (!rows[0]) throw new Refused(400, "too_many", `a business can have ${MAX_ENDPOINTS} webhooks`);
    await audit(pool, res, "webhook.create", url);
    res.status(201).json({ id: rows[0].id, secret: webhookSecret(o.master, rows[0].id, 1) });
  });
  const endpoint = `${base}/webhooks/:hook`;
  app.delete(endpoint, o.admin, async (req: Request, res: Response) => {
    const { rows } = await pool.query(
      "DELETE FROM webhook_endpoints WHERE id = $1 AND business_id = $2 RETURNING url",
      [num(req.params.hook), mine(res)],
    );
    if (!rows[0]) throw missing();
    await audit(pool, res, "webhook.remove", rows[0].url);
    res.json({ ok: true });
  });
  app.post(`${endpoint}/new-secret`, o.admin, async (req: Request, res: Response) => {
    const { rows } = await pool.query(
      "UPDATE webhook_endpoints SET secret_version = secret_version + 1 WHERE id = $1 AND business_id = $2 RETURNING url",
      [num(req.params.hook), mine(res)],
    );
    if (!rows[0]) throw missing();
    await audit(pool, res, "webhook.new_secret", rows[0].url);
    res.json({ ok: true });
  });
  app.post(`${endpoint}/test`, o.admin, async (req: Request, res: Response) => {
    const id = `evt_test_${Date.now()}`;
    const { rowCount } = await pool.query(
      `INSERT INTO webhook_deliveries (endpoint_id, event_id, type, body)
       SELECT id, $3, 'ping', $4 FROM webhook_endpoints WHERE id = $1 AND business_id = $2`,
      [
        num(req.params.hook),
        mine(res),
        id,
        JSON.stringify({ id, type: "ping", sequence: 0, created_at: new Date().toISOString(), data: {} }),
      ],
    );
    if (!rowCount) throw missing();
    res.status(202).json({ ok: true });
  });
  app.post(`${base}/deliveries/:delivery/resend`, o.admin, async (req: Request, res: Response) => {
    const { rowCount } = await pool.query(
      `UPDATE webhook_deliveries d SET state = 'waiting', attempts = 0, next_at = now() FROM webhook_endpoints e
       WHERE d.id = $1 AND e.id = d.endpoint_id AND e.business_id = $2`,
      [num(req.params.delivery), mine(res)],
    );
    if (!rowCount) throw missing();
    res.status(202).json({ ok: true });
  });
  app.post(`${base}/links`, o.admin, async (req: Request, res: Response) => {
    res.status(201).json(await createLink(pool, o.publicUrl, mine(res), LinkInput.parse(req.body)));
  });
}
