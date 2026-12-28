// Runs against a real PostgreSQL (TEST_DATABASE_URL) and a small stand-in for
// the engine that has a log, idempotency keys, and an off switch.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import request from "supertest";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { Copier } from "../src/copier.js";
import { createPool, migrate } from "../src/db.js";
import { EngineClient, ProviderClient, type EngineEvent } from "../src/engine.js";
import { LiveUpdates } from "../src/live.js";
import { Monitor } from "../src/monitor.js";

export const pool = createPool(
  process.env.TEST_DATABASE_URL ?? "postgres://lognity:lognity@127.0.0.1:5432/lognity_test",
);

export class FakeEngine {
  logId = "log-a";
  bootId = "boot-1";
  events: EngineEvent[] = [];
  keys = new Map<string, { id: string; body: string }>();
  down = false;
  ledger: object[] = []; // of the payment company
  ledgerSays: object = {}; // such as a list that was cut off
  whileLedgerIsRead: () => Promise<void> = async () => {};
  careless: { payment_id: string; key: string }[] = []; // paid for the code without Lognity
  touched: string[] = []; // retries, cancels and admin calls that reached the engine
  server: Server = createServer((req, res) => {
    if (this.down) return void req.socket.destroy();
    const url = new URL(req.url!, "http://x");
    const send = (status: number, body: object) =>
      void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/healthz")
      return send(200, {
        boot_id: this.bootId,
        log_id: this.logId,
        recovery: { replayed_records: 2, truncated_bytes: 0, interrupted_jobs: 1, took_ms: 0.1 },
      });
    if (url.pathname === "/stats") return send(200, { settings: { paused: false }, segments: [], jobs: {} });
    if (url.pathname === "/ledger") {
      const q = url.searchParams.get("q")!;
      const payments = q.startsWith("careless")
        ? this.careless.filter((p) => p.key.startsWith(q))
        : this.ledger;
      const answer = { payments, total: payments.length, repeated_calls: 99, ...this.ledgerSays };
      return void this.whileLedgerIsRead().then(() => send(200, answer));
    }
    if (url.pathname === "/payments") {
      const payment = {
        payment_id: `pay-${this.careless.length + 1}`,
        key: req.headers["idempotency-key"] as string,
      };
      this.careless.push(payment);
      return send(201, payment);
    }
    if (url.pathname === "/behaviour") return send(200, { available: true });
    if (req.method === "GET" && url.pathname.startsWith("/jobs/")) {
      const job = this.view(url.pathname.slice(6));
      return job ? send(200, job) : send(404, { error: "no such job" });
    }
    if (/^\/(admin|jobs\/)/.test(url.pathname)) {
      this.touched.push(url.pathname);
      return send(200, { path: url.pathname });
    }
    if (url.pathname === "/debug/crash") {
      this.down = true;
      return void req.socket.destroy();
    }
    if (url.pathname === "/events") {
      const after = Number(url.searchParams.get("after"));
      const limit = Number(url.searchParams.get("limit"));
      return send(200, {
        log_id: this.logId,
        last_seq: this.events.length,
        events: this.events.slice(after, after + limit),
      });
    }
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const key = req.headers["idempotency-key"] as string;
      const old = this.keys.get(key);
      if (old) return old.body === body ? send(200, this.view(old.id)) : send(409, { error: "conflict" });
      const id = `job-${this.events.length + 1}`;
      this.keys.set(key, { id, body });
      this.add("CREATED", id, { key, payload: JSON.parse(body) });
      send(201, this.view(id));
    });
  });
  view(id: string): any {
    const all = this.events.filter((e) => e.job_id === id);
    if (!all[0]) return null;
    const { key, payload, at } = all[0].data;
    const state = all.at(-1)!.type === "CREATED" ? "PENDING" : all.at(-1)!.type;
    const payment_id = all.findLast((e) => e.data.payment_id)?.data.payment_id ?? null;
    return {
      id,
      key,
      payload,
      state,
      payment_id,
      attempts: 0,
      created_ms: at,
      updated_ms: all.at(-1)!.data.at,
    };
  }
  add(type: string, job_id: string, data: object = {}) {
    const seq = this.events.length + 1;
    this.events.push({ seq, type, job_id, data: { at: 1_700_000_000_000 + seq, ...data } });
  }
  reset() {
    Object.assign(this, {
      logId: "log-a",
      bootId: "boot-1",
      events: [],
      keys: new Map(),
      down: false,
      ledger: [],
      ledgerSays: {},
      whileLedgerIsRead: async () => {},
      careless: [],
      touched: [],
    });
  }
}

export const fake = new FakeEngine();
export let engine: EngineClient;
export let provider: ProviderClient;

export async function setUp() {
  await migrate(pool);
  await migrate(pool); // running it twice must be harmless
  await new Promise<void>((r) => fake.server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(fake.server.address() as AddressInfo).port}`;
  engine = new EngineClient(url, 1000);
  provider = new ProviderClient(url, 1000);
}
export async function tearDown() {
  fake.server.close();
  await pool.end();
}
export async function reset() {
  fake.reset();
  await pool.query(
    "TRUNCATE users, recovery_codes, login_steps, identities, sign_ins, sessions, audit_log, events, jobs, copy_state, invites, members, businesses, api_keys, webhook_endpoints, webhook_deliveries, webhook_cursor, refund_links, reservations, job_slots RESTART IDENTITY",
  );
  await pool.query("INSERT INTO businesses (name, home) VALUES ('My business', true)");
}

export function makeApp(options = {}, services = {}) {
  const copier = new Copier(pool, engine);
  const live = new LiveUpdates();
  const monitor = new Monitor(engine, provider, live.notify);
  const app = createApp(
    { pool, engine, provider, copier, monitor, live, ...services },
    {
      demoMode: true,
      cookieSecure: false,
      publicUrl: "http://lognity.test",
      master: "m".repeat(32),
      localWebhooks: true,
      loginLimit: 1000,
      ...options,
    },
  );
  return { app, copier };
}
// The first account owns the server. Everybody after it joins one business.
export async function login(
  app: ReturnType<typeof createApp>,
  email = "a@example.com",
  role = "operator",
  business = 1,
) {
  const agent = request.agent(app);
  if ((await pool.query("SELECT 1 FROM users")).rowCount) {
    const { rows } = await pool.query(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id",
      [email, await hashPassword("correct horse")],
    );
    await pool.query("INSERT INTO members (user_id, business_id, role) VALUES ($1, $2, $3)", [
      rows[0].id,
      business,
      role,
    ]);
    await agent.post("/api/auth/login").send({ email, password: "correct horse" }).expect(200);
    return agent;
  }
  await agent.post("/api/auth/register").send({ email, password: "correct horse" }).expect(201);
  return agent;
}
