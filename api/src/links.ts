// A refund link lets one customer claim one refund on a page we host, or in the
// widget on the business's own site. The browser never sees an API key, and the
// amount cannot be changed by the customer.
import type { Express, Request, RequestHandler, Response } from "express";
import { z } from "zod";
import type { Pool } from "./db.js";
import type { EngineClient } from "./engine.js";
import { accepted, clientKey, Refused, submitJob } from "./businesses.js";
import { orderTotal, withNewNames } from "./job.js";
import { refundFields, refundFromEngine } from "./refund.js";
import { randomToken, sha256 } from "./secrets.js";

export const LinkInput = withNewNames(
  z.strictObject({
    ...refundFields,
    order_total_cents: orderTotal,
    expires_in_hours: z
      .int()
      .min(1)
      .max(24 * 90)
      .default(24 * 7),
  }),
);

export async function createLink(
  pool: Pool,
  publicUrl: string,
  businessId: number,
  input: z.infer<typeof LinkInput>,
) {
  // A business that a stranger opened gets as many links a day as jobs.
  const { rows: today } = await pool.query(
    `SELECT b.daily_jobs AS most FROM businesses b WHERE b.id = $1 AND b.daily_jobs <=
       (SELECT count(*) FROM refund_links WHERE business_id = $1 AND created_at > now() - interval '1 day')`,
    [businessId],
  );
  if (today[0])
    throw new Refused(422, "daily_links", `this business has made its ${today[0].most} links for one day`);
  const token = randomToken();
  const { rows } = await pool.query(
    `INSERT INTO refund_links (token_hash, business_id, order_id, amount_cents, currency, order_total_cents,
                               payment_reference, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8)) RETURNING id::float8 AS id, expires_at`,
    [
      sha256(token),
      businessId,
      input.order_id,
      input.amount_cents,
      input.currency,
      input.order_total_cents ?? null,
      input.payment_reference ?? null,
      input.expires_in_hours,
    ],
  );
  return { id: `link-${rows[0].id}`, url: `${publicUrl}/r/${token}`, expires_at: rows[0].expires_at };
}

async function find(pool: Pool, token: unknown) {
  const text = z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .safeParse(token);
  const { rows } = text.success
    ? await pool.query(
        `SELECT l.*, l.amount_cents::float8 AS amount, l.order_total_cents::float8 AS total, l.expires_at < now() AS expired,
                b.name, b.brand_color, b.allowed_origins, b.disabled_at
         FROM refund_links l JOIN businesses b ON b.id = l.business_id WHERE l.token_hash = $1`,
        [sha256(text.data)],
      )
    : { rows: [] };
  if (!rows[0] || rows[0].disabled_at)
    throw new Refused(404, "no_such_link", "This refund link does not exist.");
  return rows[0];
}

export function linkRoutes(app: Express, pool: Pool, engine: EngineClient, limit: RequestHandler): void {
  // The customer's page asks again every second or two until the money is back.
  const view = async (link: any) => {
    let refund = null;
    if (link.job_id) {
      const { status, body } = await engine.find(link.job_id);
      if (status === 200) {
        const { status, payment_id, updated_at } = refundFromEngine(body);
        refund = { status, payment_id, updated_at };
      }
    }
    return {
      platform: link.name,
      brand_color: link.brand_color,
      order_id: link.order_id,
      amount_cents: link.amount,
      currency: link.currency,
      expired: link.expired && !link.claimed_at,
      claimed: link.claimed_at !== null,
      refund,
    };
  };
  app.get(
    "/api/links/:token",
    limit,
    async (req: Request, res: Response) => void res.json(await view(await find(pool, req.params.token))),
  );

  app.post("/api/links/:token/claim", limit, async (req: Request, res: Response) => {
    const { reason } = z
      .strictObject({ reason: z.string().trim().max(200).default("") })
      .parse(req.body ?? {});
    const link = await find(pool, req.params.token);
    if (link.expired && !link.claimed_at) throw new Refused(410, "expired", "This refund link has expired.");
    // The first reason is kept. A second click then sends exactly the same
    // request with the same key, and the engine finds the first refund.
    const {
      rows: [kept],
    } = await pool.query(
      `UPDATE refund_links SET claimed_at = coalesce(claimed_at, now()), reason = coalesce(reason, $2)
       WHERE id = $1 RETURNING reason`,
      [link.id, reason],
    );
    const refund = {
      order_id: link.order_id,
      amount_cents: link.amount,
      currency: link.currency,
      reason: kept.reason,
      ...(link.payment_reference && { payment_reference: link.payment_reference }),
    };
    let job;
    try {
      job = accepted(
        await submitJob(
          pool,
          engine,
          Number(link.business_id),
          clientKey(Number(link.business_id), `link-${link.id}`),
          refund,
          { orderTotal: link.total ?? undefined },
        ),
      );
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      await pool.query("UPDATE refund_links SET claimed_at = NULL WHERE id = $1 AND job_id IS NULL", [
        link.id,
      ]);
      // The customer should not read about limits they know nothing of.
      throw new Refused(
        err.status,
        err.code,
        `This refund cannot be paid right now. Please contact ${link.name}.`,
      );
    }
    await pool.query("UPDATE refund_links SET job_id = $2 WHERE id = $1", [link.id, job.id]);
    res.json(await view({ ...link, claimed_at: new Date(), job_id: job.id }));
  });

  // Only the sites a business has listed may show its refund page in a frame.
  app.get("/r/:token", async (req, res, next) => {
    const link = await find(pool, req.params.token).catch(() => null);
    const origins = ["'self'", ...(link?.allowed_origins ?? [])].join(" ");
    const csp = String(res.getHeader("Content-Security-Policy") ?? "").replace(
      /frame-ancestors [^;]+/,
      `frame-ancestors ${origins}`,
    );
    res.setHeader("Content-Security-Policy", csp);
    res.removeHeader("X-Frame-Options");
    res.setHeader("Cache-Control", "no-store");
    next();
  });
}
