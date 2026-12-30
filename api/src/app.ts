import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { z } from "zod";
import { accountRoutes } from "./accounts.js";
import { audit } from "./audit.js";
import {
  BUSINESS_HEADER,
  knowsDevice,
  requireBusiness,
  requireOwner,
  requireRole,
  requireUser,
  type Business,
  type User,
} from "./auth.js";
import { dashboardKey, isOwn, Refused, submitJob } from "./businesses.js";
import { connectRoutes } from "./connect.js";
import { rebuildCopy, type Copier } from "./copier.js";
import type { Pool } from "./db.js";
import { failureAlert, guideRoutes } from "./guide.js";
import type { Strangers } from "./config.js";
import {
  EngineUnavailable,
  type Answer,
  type Behaviour,
  type EngineClient,
  type ProviderClient,
  type Ledger,
} from "./engine.js";
import { Lab, SCENARIOS } from "./lab.js";
import { linkRoutes } from "./links.js";
import type { LiveUpdates } from "./live.js";
import type { Mailer } from "./mail.js";
import type { Monitor } from "./monitor.js";
import { tryRoutes, type TryIt, type TryLimits } from "./tryit.js";
import { publicApi } from "./public.js";
import { secondRoutes } from "./second.js";
import { signInRoutes, type Provider } from "./signin.js";
import { failure } from "./errors.js";
import { ClientKey, JobId, JobInput, toPayload, TYPES } from "./job.js";

export interface Services {
  pool: Pool;
  engine: EngineClient;
  provider: ProviderClient;
  copier: Copier;
  monitor: Monitor;
  live: LiveUpdates;
  mail?: Mailer | null; // null: people copy the links by hand
  tryIt?: TryIt; // a second, empty engine that anybody may kill
}

export interface AppOptions {
  demoMode: boolean;
  cookieSecure: boolean;
  publicUrl: string;
  master: string; // see secrets.ts
  localWebhooks?: boolean;
  setupCode?: string;
  signup?: boolean; // anybody can make an account, with a business of their own
  signupPassword?: boolean; // also with a password, whose email nobody has checked
  contact?: string; // whom to ask about personal data, shown on the privacy page
  strangers?: Strangers | null; // limits for them
  signIn?: Provider[];
  keyLimit?: number;
  trustProxy?: number;
  webDir?: string;
  loginLimit?: number;
  killWindowMs?: number;
  tryLimits?: TryLimits;
}

const STATES = [
  "PENDING",
  "RUNNING",
  "UNKNOWN",
  "RECONCILING",
  "RETRY_WAIT",
  "DONE",
  "DEAD",
  "CANCELLED",
] as const;

const JobQuery = z.object({
  state: z.preprocess(
    (v) => (typeof v === "string" && v ? v.split(",") : undefined),
    z.array(z.enum(STATES)).optional(),
  ),
  q: z.string().max(200).default(""),
  days: z.coerce.number().int().min(0).max(3650).default(0), // 0 = all
  sort: z.enum(["created_at", "updated_at", "amount_cents", "attempts"]).default("created_at"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  from: z.iso.datetime().optional(), // this moment and later
  to: z.iso.datetime().optional(), // before this moment
  type: z.enum(TYPES).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  tests: z.enum(["show", "hide"]).default("show").catch("show"),
});
const PAGE_SIZE = 25;
// What the simulator does wrong right now, or null. A real payment company has no such switches.
const simulating = (b: Behaviour | null) => {
  if (!b || (b.kind ?? "simulator") !== "simulator") return null;
  const { available, latency_ms, fail_percent, delay_percent, drop_percent } = b;
  return available && !latency_ms && !fail_percent && !delay_percent && !drop_percent
    ? null
    : { available, latency_ms, fail_percent, delay_percent, drop_percent };
};
const LEDGER_SCAN = 5000; // newest payments of the whole server that a search looks through
const CLOCKS_DIFFER_MS = 60_000; // ours and the payment company's

const EventQuery = z.object({
  type: z
    .string()
    .regex(/^[A-Z_]{0,20}$/)
    .default(""),
  job: z.string().max(40).default(""),
  before: z.coerce.number().int().min(0).default(0),
});

const EngineSettings = z.strictObject({
  max_failures: z.int().min(1).max(100),
  workers: z.int().min(1).max(64),
  backoff_base_ms: z.int().min(1).max(3_600_000),
  backoff_cap_ms: z.int().min(1).max(86_400_000),
});
const Percent = z.int().min(0).max(100);
const BehaviourInput = z.strictObject({
  available: z.boolean(),
  latency_ms: z.int().min(0).max(5000),
  fail_percent: Percent,
  delay_percent: Percent,
  drop_percent: Percent,
});

const OverviewQuery = z.object({
  // The moments when the reader's days begin, and one for the end. The browser knows its own
  // time zone best: PostgreSQL does not know every name that browsers use for one.
  days: z
    .string()
    .max(400)
    .transform((s) => s.split(","))
    .pipe(z.array(z.iso.datetime()).min(2).max(9))
    .optional(),
});

const JOB_COLUMNS = `id, type, key, state, order_id, amount_cents::float8 AS amount_cents, currency, reason,
  simulate, attempts, failures, lookups, maybe_paid, next_run_at, payment_id, last_error, created_at,
  updated_at, payment_reference, test`;

// PostgreSQL cannot store a zero character. And a request nested thousands of levels deep
// would use up the stack of whatever walks through it, so this stops at 20.
const unfit = (value: unknown, depth = 0): string | null => {
  if (typeof value === "string") return value.includes("\0") ? "the request contains a zero character" : null;
  if (typeof value !== "object" || value === null) return null;
  if (depth === 20) return "the request is nested too deeply";
  for (const [key, inner] of Object.entries(value)) {
    const problem = unfit(key) ?? unfit(inner, depth + 1);
    if (problem) return problem;
  }
  return null;
};

export function createApp(services: Services, options: AppOptions) {
  const { pool, engine, provider, copier, monitor, live } = services;
  const lab = new Lab(engine, provider, live.notify);
  const app = express();
  app.set("trust proxy", options.trustProxy ?? 0);
  app.use(
    helmet({
      // These two force HTTPS, which would break a plain http://localhost run.
      strictTransportSecurity: options.cookieSecure,
      contentSecurityPolicy: {
        directives: { upgradeInsecureRequests: options.cookieSecure ? [] : null },
      },
    }),
  );
  // Before everything that reads a body or a cookie: it needs neither.
  tryRoutes(app, services.tryIt, options.tryLimits);
  app.use(express.json({ limit: "16kb" }));
  app.use(["/api", "/v1"], (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    // A second lock behind the SameSite cookie, which a neighbouring subdomain
    // could pass. Browsers set this header themselves; pages cannot fake it.
    const from = req.get("Sec-Fetch-Site");
    if (!["GET", "HEAD"].includes(req.method) && from && from !== "same-origin" && from !== "none")
      return void res.status(403).json(failure("other_site", "requests from other sites are not allowed"));
    const problem = unfit(/%00/.test(req.originalUrl) ? "\0" : req.body);
    if (problem) return void res.status(400).json(failure("bad_request", problem));
    next();
  });
  // No CORS headers are sent, so browsers keep other sites out by default.
  app.use(
    ["/api", "/v1"],
    rateLimit({ windowMs: 60_000, limit: 3000, message: failure("rate_limited", "too many requests") }),
  );

  // Three kinds of routes: for a person, for one business, and for the whole server.
  const person = requireUser(pool);
  const member = [person, requireBusiness(pool)];
  const operator = [...member, requireRole("operator")];
  const admin = [...member, requireRole("admin")];
  const owner = [person, requireOwner];
  const me = (res: Response) => res.locals.user as User;
  const mine = (res: Response) => res.locals.business as Business;
  const pass = (res: Response, { status, body }: Answer) => void res.status(status).json(body);
  // Two limits on guessing: per address, and per account from any address.
  const guesses = { windowMs: 15 * 60_000, message: { error: "too many attempts, try again later" } };
  const attempts = [
    rateLimit({ ...guesses, limit: options.loginLimit ?? 30 }),
    rateLimit({
      ...guesses,
      limit: 20,
      skipSuccessfulRequests: true,
      // Wrong guesses from strangers must not lock out the person who owns the account,
      // so a browser that logged in here before is counted on its own.
      keyGenerator: (req) => {
        if (typeof req.body?.email !== "string") return ipKeyGenerator(req.ip ?? "");
        const email = req.body.email.toLowerCase();
        return `${knowsDevice(req, options.master, email) ? "known browser" : "account"} ${email}`;
      },
    }),
  ];

  if (options.strangers)
    app.use(
      "/api",
      rateLimit({
        windowMs: 60_000,
        limit: options.strangers.changesPerMinute,
        skip: (req) => req.method === "GET" || req.method === "HEAD",
        message: { error: "too many changes in one minute, wait a little" },
      }),
    );

  app.get("/api/healthz", (_req, res) => void res.json({ ok: true }));

  // Jobs have a limit in businesses.ts. Everything else that leaves a line in the database, or
  // sends a message to somebody's server, is counted here for each business.
  if (options.strangers)
    admin.push(
      rateLimit({
        windowMs: 3_600_000,
        limit: options.strangers.setupsPerHour,
        skip: (req) => req.method === "GET",
        keyGenerator: (_req, res) => String(mine(res as Response).id),
        message: { error: "this business changed too much in one hour, try again later" },
      }),
    );

  accountRoutes(app, pool, {
    person,
    admin,
    attempts,
    secure: options.cookieSecure,
    master: options.master,
    publicUrl: options.publicUrl,
    setupCode: options.setupCode ?? "",
    signup: options.signup ?? false,
    signupPassword: options.signupPassword ?? false,
    contact: options.contact ?? "",
    strangers: options.strangers ?? null,
    signIn: options.signIn ?? [],
    mail: services.mail ?? null,
  });
  // Counted apart, so that a login with a code does not use up two of the tries that a whole
  // office or college behind one address shares. Codes have a limit per account of their own.
  secondRoutes(app, pool, {
    person,
    attempts: [rateLimit({ ...guesses, limit: options.loginLimit ?? 30 })],
    secure: options.cookieSecure,
    master: options.master,
    mail: services.mail ?? null,
  });
  signInRoutes(app, pool, {
    person,
    attempts,
    list: options.signIn ?? [],
    publicUrl: options.publicUrl,
    secure: options.cookieSecure,
    master: options.master,
    signup: options.signup ?? false,
    strangers: options.strangers ?? null,
  });
  connectRoutes(app, pool, {
    admin,
    owner,
    master: options.master,
    localWebhooks: options.localWebhooks ?? false,
    publicUrl: options.publicUrl,
  });
  guideRoutes(app, pool, engine, provider, member);
  linkRoutes(
    app,
    pool,
    engine,
    rateLimit({ windowMs: 60_000, limit: 120, message: { error: "too many requests" } }),
  );
  app.use("/v1", publicApi(pool, engine, options));

  // Works without a business, so the page can find out which ones there are.
  app.get("/api/me", person, async (req, res) => {
    const { id, email, owner } = me(res);
    const { rows: businesses } = await pool.query(
      `SELECT b.id::float8 AS id, b.name, m.role FROM members m JOIN businesses b ON b.id = m.business_id
       WHERE m.user_id = $1 ORDER BY b.id`,
      [id],
    );
    const {
      rows: [login],
    } = await pool.query(
      "SELECT password_hash IS NOT NULL AS password, second_on, ARRAY(SELECT provider FROM identities WHERE user_id = $1 ORDER BY 1) AS connected FROM users WHERE id = $1",
      [id],
    );
    const business =
      businesses.find((b) => String(b.id) === req.get(BUSINESS_HEADER)) ?? businesses[0] ?? null;
    res.json({
      email,
      owner,
      business,
      businesses,
      demoMode: options.demoMode,
      publicUrl: options.publicUrl,
      localWebhooks: !!options.localWebhooks,
      hasPassword: login.password,
      secondStep: login.second_on,
      canEmail: !!services.mail,
      connected: login.connected,
      signIn: (options.signIn ?? []).map(({ id, name }) => ({ id, name })),
      signup: !!options.signup,
      signupPassword: !!options.signupPassword,
    });
  });

  app.post("/api/jobs", operator, async (req: Request, res: Response) => {
    const user = me(res);
    const business = mine(res).id;
    const key = ClientKey.safeParse(req.get("Idempotency-Key"));
    if (!key.success)
      return void res.status(400).json({
        error: `Idempotency-Key ${key.error.issues[0]!.message}`,
      });
    const job = JobInput.parse(req.body);
    if (job.simulate && !options.demoMode)
      return void res.status(400).json({ error: "simulate works only in demo mode" });
    // Business and user are part of the key, so nobody can collide with somebody else.
    const result = await submitJob(
      pool,
      engine,
      business,
      dashboardKey(business, user.id, key.data),
      toPayload(job),
      { orderTotal: job.order_total_cents, userId: user.id },
    );
    if (result.status >= 400) return void res.status(result.status).json({ error: result.body.error });
    const { id, key: fullKey, state } = result.body;
    res.status(result.status).json({ id, key: fullKey, state });
  });

  app.get("/api/stream", person, (req, res) => live.connect(req, res, me(res).id));

  app.get("/api/overview", member, async (req: Request, res: Response) => {
    const { days: starts } = OverviewQuery.parse(req.query);
    const business = mine(res).id;
    // Demos do not count as work done. Before the first real job there is nothing else to show.
    const real = !!(
      await pool.query("SELECT 1 FROM jobs WHERE business_id = $1 AND NOT test LIMIT 1", [business])
    ).rowCount;
    const [counts, latency, recent, days, tests] = await Promise.all([
      pool.query(
        "SELECT state, count(*)::int AS n FROM jobs WHERE business_id = $1 AND NOT (test AND $2) GROUP BY state",
        [business, real],
      ),
      pool.query(
        `SELECT count(*)::int AS n,
                percentile_cont(ARRAY[0.5, 0.95, 0.99]) WITHIN GROUP
                  (ORDER BY extract(epoch FROM updated_at - created_at)::float8 * 1000) AS p,
                count(*) FILTER (WHERE attempts > 1)::int AS retried
         FROM jobs WHERE business_id = $1 AND state = 'DONE' AND updated_at > now() - interval '1 day'`,
        [business],
      ),
      pool.query(
        `SELECT ${JOB_COLUMNS} FROM jobs WHERE business_id = $1 AND NOT (test AND $2) ORDER BY created_at DESC, last_seq DESC LIMIT 6`,
        [business, real],
      ),
      pool.query(
        `SELECT count(j.id)::int AS n FROM generate_series(1, cardinality($2::timestamptz[]) - 1) i
         LEFT JOIN jobs j ON j.business_id = $1 AND NOT (j.test AND $3) AND j.created_at >= ($2::timestamptz[])[i] AND j.created_at < ($2::timestamptz[])[i + 1]
         GROUP BY i ORDER BY i`,
        [business, starts ?? [], real],
      ),
      pool.query("SELECT count(*)::int AS n FROM jobs WHERE business_id = $1 AND test", [business]),
    ]);
    const [p50, p95, p99] = latency.rows[0].p ?? [null, null, null];
    res.json({
      counts: Object.fromEntries(counts.rows.map((r) => [r.state, r.n])),
      latency: { p50, p95, p99, jobs: latency.rows[0].n, retried: latency.rows[0].retried },
      days: days.rows.map((r) => r.n),
      tests: tests.rows[0].n,
      only_tests: !real, // then the numbers above are about them
      recent: recent.rows,
    });
  });

  // The strip that every page shows.
  app.get("/api/status", member, async (_req: Request, res: Response) => {
    const business = mine(res).id;
    const { health, ...engineStatus } = copier.status;
    const [dead, interrupted, notices, alert] = await Promise.all([
      pool.query(
        "SELECT count(*)::int AS n FROM jobs WHERE business_id = $1 AND state = 'DEAD' AND NOT (test AND EXISTS (SELECT 1 FROM jobs WHERE business_id = $1 AND NOT test))",
        [business],
      ),
      // How many of this business's jobs the last restart interrupted.
      pool.query(
        `SELECT count(*)::int AS n FROM events e JOIN jobs j ON j.id = e.job_id
         WHERE j.business_id = $1 AND e.type = 'RECOVERED' AND e.at > to_timestamp($2::float8 / 1000)`,
        [business, (health?.started_ms ?? Date.now()) - 5000],
      ),
      pool.query(
        `SELECT e.seq::float8 AS seq, e.type, e.job_id, e.at, j.type AS job_type FROM events e LEFT JOIN jobs j ON j.id = e.job_id
         WHERE (j.business_id = $1 AND e.type IN ('DEAD', 'RECOVERED')) OR (e.job_id = 'engine' AND e.type IN ('PAUSED', 'RESUMED'))
         ORDER BY e.seq DESC LIMIT 8`,
        [business],
      ),
      failureAlert(pool, business),
    ]);
    res.json({
      now: Date.now(),
      engine: { ...engineStatus, interrupted: interrupted.rows[0].n, ...(me(res).owner && { health }) },
      paused: monitor.latest?.settings.paused ?? false,
      providerUp: monitor.providerUp,
      simulator: (monitor.behaviour?.kind ?? "simulator") === "simulator",
      simulating: simulating(monitor.behaviour),
      dead: dead.rows[0].n,
      alert,
      notices: notices.rows,
    });
  });

  app.get("/api/system", owner, (_req: Request, res: Response) => {
    res.json({ samples: monitor.samples, stats: monitor.latest, cores: monitor.cores });
  });

  app.get("/api/jobs", member, async (req: Request, res: Response) => {
    const f = JobQuery.parse(req.query);
    // sort and dir come from fixed lists above; everything else is a parameter.
    const { rows } = await pool.query(
      `SELECT ${JOB_COLUMNS}, count(*) OVER ()::int AS total FROM jobs
       WHERE business_id = $4 AND ($1::text[] IS NULL OR state = ANY ($1))
         AND ($2 = '' OR id = $2 OR payment_id = $2 OR strpos(lower(order_id), lower($2)) > 0
              OR strpos(key, $2) > 0)
         AND ($3 = 0 OR created_at > now() - make_interval(days => $3))
         AND ($7::timestamptz IS NULL OR created_at >= $7) AND ($8::timestamptz IS NULL OR created_at < $8)
         AND ($9::text IS NULL OR type = $9) AND NOT (test AND $10)
       ORDER BY ${f.sort} ${f.dir} NULLS LAST, last_seq DESC LIMIT $5 OFFSET $6`,
      [
        f.state ?? null,
        f.q.trim(),
        f.days,
        mine(res).id,
        PAGE_SIZE,
        (f.page - 1) * PAGE_SIZE,
        f.from ?? null,
        f.to ?? null,
        f.type ?? null,
        f.tests === "hide",
      ],
    );
    res.json({
      jobs: rows.map(({ total: _, ...job }) => job),
      total: rows[0]?.total ?? 0,
      pageSize: PAGE_SIZE,
    });
  });

  const noSuchJob = (res: Response) =>
    new Refused(
      404,
      "not_found",
      `There is no such job in ${mine(res).name}. If you work for more than one business, choose the other one in the menu at the top.`,
    );
  app.get("/api/jobs/:id", member, async (req: Request, res: Response) => {
    const job = await pool.query(`SELECT ${JOB_COLUMNS} FROM jobs WHERE id = $1 AND business_id = $2`, [
      req.params.id,
      mine(res).id,
    ]);
    if (!job.rows[0]) throw noSuchJob(res);
    const events = await pool.query(
      "SELECT seq::float8 AS seq, type, job_id, data, at FROM events WHERE job_id = $1 ORDER BY seq",
      [req.params.id],
    );
    res.json({ job: job.rows[0], events: events.rows });
  });

  for (const action of ["retry", "cancel"] as const)
    app.post(`/api/jobs/:id/${action}`, operator, async (req: Request, res: Response) => {
      const id = JobId.parse(req.params.id);
      // The engine knows the owner of every job. The copy may be a moment behind.
      const { status, body } = await engine.find(id);
      if (status !== 200 || !isOwn(body, mine(res))) throw noSuchJob(res);
      const answer = await engine[action](id, me(res).email);
      if (answer.status === 200) await audit(pool, res, `job.${action}`, id);
      pass(res, answer);
    });

  app.get("/api/events", member, async (req: Request, res: Response) => {
    const f = EventQuery.parse(req.query);
    const { rows } = await pool.query(
      `SELECT e.seq::float8 AS seq, e.type, e.job_id, e.data, e.at, j.type AS job_type FROM events e LEFT JOIN jobs j ON j.id = e.job_id
       WHERE (j.business_id = $4 OR ($5 AND e.job_id = 'engine'))
         AND ($1 = '' OR e.type = $1) AND ($2 = '' OR e.job_id = $2) AND ($3 = 0 OR e.seq < $3)
       ORDER BY e.seq DESC LIMIT 50`,
      [f.type, f.job.trim(), f.before, mine(res).id, me(res).owner],
    );
    res.json({ events: rows });
  });

  // Finished jobs that the payment company does not know. A list can be cut off at the old
  // end, so then only jobs that are surely newer than its oldest line count.
  const missingFrom = async (ledger: Ledger, business: number, upTo: string) => {
    const whole = ledger.complete ?? ledger.total <= ledger.payments.length;
    const oldest = ledger.payments.reduce((least, p) => Math.min(least, p.at), Infinity);
    if (!whole && oldest === Infinity) return { total: 0, jobs: [] };
    const { rows } = await pool.query(
      `SELECT id, order_id, type, amount_cents::float8 AS amount_cents, currency, created_at,
              count(*) OVER ()::int AS total
       FROM jobs
       WHERE business_id = $1 AND state = 'DONE' AND last_seq <= $2 AND key <> ALL ($3) AND created_at > $4
       ORDER BY last_seq DESC LIMIT 5`,
      [business, upTo, ledger.payments.map((p) => p.key), new Date(whole ? 0 : oldest + CLOCKS_DIFFER_MS)],
    );
    return { total: rows[0]?.total ?? 0, jobs: rows.map(({ total: _, ...job }) => job) };
  };

  app.get("/api/ledger", member, async (req: Request, res: Response) => {
    // The payment company has one ledger for the whole server. Keep only the lines
    // whose key belongs to this business, and count again. Not the job number: after a
    // restore the engine gives numbers out again, maybe to another business.
    const q = z.string().max(200).default("").parse(req.query.q).trim();
    // Before the ledger is read. A job that finishes in between is not missing, only new.
    const { rows: mark } = await pool.query(
      "SELECT coalesce(max(last_seq), 0) AS seq FROM jobs WHERE business_id = $1",
      [mine(res).id],
    );
    const ledger = await provider.ledger(q, LEDGER_SCAN);
    // Compare two independent records: the provider's ledger and the engine's log.
    const { rows } = await pool.query(
      "SELECT id, key, state, payment_id FROM jobs WHERE business_id = $2 AND key = ANY ($1)",
      [ledger.payments.map((p) => p.key), mine(res).id],
    );
    const jobs = new Map(rows.map((r) => [r.key, r]));
    const own = ledger.payments.filter((p) => jobs.has(p.key));
    res.json({
      total: own.length,
      missing: q ? { total: 0, jobs: [] } : await missingFrom(ledger, mine(res).id, mark[0].seq),
      repeated_calls: own.reduce((n, p) => n + Math.max(0, (p.calls ?? 1) - 1), 0),
      payments: own.slice(0, 100).map((p) => {
        const job = jobs.get(p.key);
        // A real company can accept a refund and fail to deliver it days later.
        const match =
          p.status === "failed"
            ? "failed"
            : job?.payment_id === p.payment_id
              ? "matched"
              : job?.payment_id
                ? "different"
                : "pending";
        return { ...p, job_id: job.id, match };
      }),
    });
  });

  app.get("/api/provider", member, async (_req: Request, res: Response) => {
    const behaviour = await provider.behaviour();
    res.json(me(res).owner ? behaviour : { kind: behaviour.kind, available: behaviour.available });
  });
  app.put("/api/provider", owner, async (req: Request, res: Response) => {
    if (!options.demoMode)
      return void res.status(403).json({ error: "the simulator works only in demo mode" });
    const behaviour = BehaviourInput.parse(req.body);
    const answer = await provider.changeBehaviour(behaviour);
    await monitor.sample();
    await audit(pool, res, "provider.change", undefined, behaviour);
    live.notify();
    pass(res, answer);
  });

  for (const action of ["pause", "resume"] as const)
    app.post(`/api/admin/${action}`, owner, async (_req: Request, res: Response) => {
      const answer = await engine[action](me(res).email);
      await audit(pool, res, `engine.${action}`);
      await monitor.sample();
      pass(res, answer);
    });

  app.put("/api/admin/settings", owner, async (req: Request, res: Response) => {
    const settings = EngineSettings.parse(req.body);
    const answer = await engine.changeSettings(settings, me(res).email);
    if (answer.status === 200) await audit(pool, res, "engine.settings", undefined, settings);
    await monitor.sample();
    pass(res, answer);
  });

  app.post("/api/admin/rebuild", owner, async (_req: Request, res: Response) => {
    const result = await rebuildCopy(pool, engine);
    await audit(pool, res, "copy.rebuild", undefined, {
      events: result.after.events,
      identical: result.identical,
    });
    live.notify();
    res.json(result);
  });

  app.get("/api/admin/audit", admin, async (_req: Request, res: Response) => {
    const { rows } = await pool.query(
      `SELECT id::float8 AS id, at, email, action, target, detail FROM audit_log
       WHERE business_id = $1 OR ($2 AND business_id IS NULL) ORDER BY id DESC LIMIT 100`,
      [mine(res).id, me(res).owner],
    );
    res.json({ entries: rows });
  });

  app.get(
    "/api/lab",
    member,
    (_req: Request, res: Response) =>
      void res.json({ run: lab.last?.business === mine(res).id ? lab.last : null }),
  );

  if (options.demoMode) {
    // One limit for everybody, because there is only one engine to kill.
    const killLimit = rateLimit({
      windowMs: options.killWindowMs ?? 15_000,
      limit: 1,
      keyGenerator: () => "engine",
      skipFailedRequests: true,
      message: { error: "the server was killed a moment ago, wait a few seconds" },
    });
    app.post("/api/demo/kill", owner, killLimit, async (_req: Request, res: Response) => {
      const result = await engine.crash();
      if (!result.killed) return void res.status(429).json({ error: result.error });
      copier.markDown();
      await audit(pool, res, "engine.kill");
      res.status(202).json({ killed: true });
    });
  }

  if (options.demoMode)
    app.post("/api/lab", operator, async (req: Request, res: Response) => {
      const { scenario } = z.strictObject({ scenario: z.string() }).parse(req.body);
      const found = SCENARIOS.find((s) => s.id === scenario);
      if (!found) return void res.status(400).json({ error: "no such experiment" });
      if (lab.busy) return void res.status(409).json({ error: "another experiment is still running" });
      const stats = await engine.stats();
      if (stats.settings.paused) return void res.status(409).json({ error: "resume the engine first" });
      // Checked again inside start(), with no await in between.
      if (lab.busy) return void res.status(409).json({ error: "another experiment is still running" });
      const run = lab.start(found, me(res), mine(res).id);
      await audit(pool, res, "lab.run", scenario);
      res.status(202).json({ run });
    });

  app.use(
    ["/api", "/v1"],
    (_req, res) => void res.status(404).json(failure("no_such_address", "there is nothing at this address")),
  );

  if (options.webDir) {
    const root = path.resolve(options.webDir);
    // Other sites load this one file; everything else is only for our own pages.
    app.get("/embed.js", (_req, res, next) => {
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      next();
    });
    app.use(express.static(root));
    app.get("/{*any}", (_req, res) => res.sendFile("index.html", { root }));
  }

  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) {
      const issue = err.issues[0]!;
      // Name the field as the caller wrote it, or by its new name if it is missing.
      const field = issue.path
        .join(".")
        .replace(/^(amount|order_total)_cents$/, (old, start) =>
          req.body?.[old] === undefined ? `${start}_minor` : old,
        );
      return void res.status(400).json(failure("bad_request", `${field || "request"}: ${issue.message}`));
    }
    if (err instanceof Refused) return void res.status(err.status).json(failure(err.code, err.message));
    if (err instanceof EngineUnavailable)
      return void res.status(503).json({
        ...failure(
          "try_again",
          req.method === "GET"
            ? "The engine or the provider did not answer. Please wait a moment."
            : "The engine did not answer. It is safe to send the same request again with the same key.",
        ),
        retry: true,
      });
    if (err.status >= 400 && err.status < 500)
      return void res
        .status(err.status)
        .json(
          err.status === 413
            ? failure("too_large", "the request is too large")
            : failure("bad_request", "the request is not valid JSON"),
        );
    console.error(err);
    res.status(500).json(failure("internal", "something went wrong on our side"));
  });
  return app;
}
