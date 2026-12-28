// The API that a business calls from their servers.
import { Router, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { Pool } from "./db.js";
import type { EngineClient } from "./engine.js";
import { failure } from "./errors.js";
import {
  ClientKey,
  JobId,
  jobFromEngine,
  jobFromRow,
  JobInput,
  STATUS_STATES,
  STATUSES,
  timelineStep,
  toPayload,
  TYPES,
  type JobStatus,
  type Payload,
} from "./job.js";
import { createLink, LinkInput } from "./links.js";
import { openapi } from "./openapi.js";
import {
  accepted,
  clientKey,
  isOwn,
  Refused,
  requireKey,
  requireWrite,
  submitJob,
  type Client,
} from "./businesses.js";
import { REFUND_STATUS, refundFromEngine, refundFromRow, RefundInput, type RefundStatus } from "./refund.js";
import { sha256 } from "./secrets.js";

const moment = z.iso
  .datetime({ offset: true, message: "use a moment such as 2026-12-25T00:00:00Z" })
  .optional();
const Page = z.object({
  order_id: z.string().max(64).optional(),
  from: moment, // this moment and later
  to: moment, // before this moment
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: JobId.optional(),
});
const JobList = Page.extend({ status: z.enum(STATUSES).optional(), type: z.enum(TYPES).optional() });
const RefundList = Page.extend({
  status: z.enum(Object.keys(REFUND_STATUS) as [RefundStatus, ...RefundStatus[]]).optional(),
});

export function publicApi(
  pool: Pool,
  engine: EngineClient,
  options: { demoMode: boolean; publicUrl: string; keyLimit?: number },
) {
  const v1 = Router();
  v1.get("/openapi.json", (_req, res) => void res.json(openapi(options.publicUrl)));
  v1.use(
    rateLimit({
      windowMs: 60_000,
      limit: options.keyLimit ?? 600,
      keyGenerator: (req) => {
        const key = req.get("Authorization");
        return key ? sha256(key).toString("hex") : ipKeyGenerator(req.ip ?? "");
      },
      message: failure("rate_limited", "too many requests, slow down"),
    }),
  );
  v1.use(requireKey(pool));

  const client = (res: Response) => res.locals.client as Client;
  // Asks the engine, because the copy in PostgreSQL is a moment behind.
  const own = async (res: Response, id: unknown, onlyRefunds: boolean) => {
    const { status, body } = await engine.find(JobId.parse(id));
    if (
      status !== 200 ||
      !isOwn(body, client(res)) ||
      (onlyRefunds && (body.payload.type ?? "refund") !== "refund")
    )
      throw new Refused(404, "not_found", onlyRefunds ? "no such refund" : "no such job");
    return body;
  };
  const submit = async (req: Request, res: Response, payload: Payload, orderTotal?: number) => {
    const key = ClientKey.parse(req.get("Idempotency-Key"), { path: ["Idempotency-Key"] } as any);
    if (payload.simulate && !options.demoMode)
      throw new Refused(400, "demo_only", "simulate works only in demo mode");
    const answer = await submitJob(pool, engine, client(res).id, clientKey(client(res).id, key), payload, {
      orderTotal,
    });
    res.status(answer.status);
    return accepted(answer);
  };
  const list = async (
    res: Response,
    f: z.infer<typeof Page>,
    statuses: JobStatus[] | null,
    type: string | null,
  ) => {
    const { rows } = await pool.query(
      `SELECT * FROM jobs WHERE business_id = $1 AND ($2::text IS NULL OR order_id = $2)
         AND ($3::text[] IS NULL OR state = ANY ($3)) AND ($6::text IS NULL OR type = $6)
         AND ($7::timestamptz IS NULL OR created_at >= $7) AND ($8::timestamptz IS NULL OR created_at < $8)
         AND ($4::bigint IS NULL OR substr(id, 5)::bigint < $4)
       ORDER BY substr(id, 5)::bigint DESC LIMIT $5`,
      [
        client(res).id,
        f.order_id ?? null,
        statuses?.flatMap((s) => STATUS_STATES[s]) ?? null,
        f.before?.slice(4) ?? null,
        f.limit + 1,
        type,
        f.from ?? null,
        f.to ?? null,
      ],
    );
    return { rows: rows.slice(0, f.limit), has_more: rows.length > f.limit };
  };

  v1.get("/me", (_req, res) => {
    const { name, canWrite } = client(res);
    res.json({ business: name, platform: name, can_write: canWrite, demo: options.demoMode }); // platform: its older name
  });

  v1.post("/jobs", requireWrite, async (req: Request, res: Response) => {
    const job = JobInput.parse(req.body);
    const made = await submit(req, res, toPayload(job), job.order_total_cents);
    res.json(jobFromEngine(made));
  });
  v1.get("/jobs", async (req, res) => {
    const f = JobList.parse(req.query);
    const { rows, has_more } = await list(res, f, f.status ? [f.status] : null, f.type ?? null);
    res.json({ jobs: rows.map(jobFromRow), has_more });
  });
  v1.get("/jobs/:id", async (req, res) => {
    const job = await own(res, req.params.id, false);
    const { rows } = await pool.query("SELECT type, data FROM events WHERE job_id = $1 ORDER BY seq", [
      job.id,
    ]);
    res.json({ ...jobFromEngine(job), timeline: rows.map(timelineStep) });
  });

  v1.post("/refunds", requireWrite, async (req: Request, res: Response) => {
    const { order_total_cents, ...refund } = RefundInput.parse(req.body);
    const made = await submit(req, res, refund, order_total_cents);
    res.json(refundFromEngine(made));
  });
  v1.get("/refunds", async (req, res) => {
    const f = RefundList.parse(req.query);
    const { rows, has_more } = await list(res, f, f.status ? REFUND_STATUS[f.status] : null, "refund");
    res.json({ refunds: rows.map(refundFromRow), has_more });
  });
  v1.get(
    "/refunds/:id",
    async (req, res) => void res.json(refundFromEngine(await own(res, req.params.id, true))),
  );

  for (const kind of ["jobs", "refunds"] as const)
    for (const action of ["retry", "cancel"] as const)
      v1.post(`/${kind}/:id/${action}`, requireWrite, async (req: Request, res: Response) => {
        const job = await own(res, req.params.id, kind === "refunds");
        const answer = await engine[action](job.id, `the app of ${client(res).name}`);
        if (answer.status === 409) throw new Refused(409, "not_allowed", answer.body.error);
        res.json((kind === "jobs" ? jobFromEngine : refundFromEngine)(accepted(answer)));
      });

  v1.post("/refund_links", requireWrite, async (req: Request, res: Response) => {
    res
      .status(201)
      .json(await createLink(pool, options.publicUrl, client(res).id, LinkInput.parse(req.body)));
  });
  return v1;
}
