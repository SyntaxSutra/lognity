import { EventEmitter } from "node:events";
import { inTransaction, type Client, type Pool } from "./db.js";
import { movesMoney } from "./job.js";
import { enqueue } from "./webhooks.js";
import type { EngineClient, EngineEvent, Health } from "./engine.js";

// Copies one page of engine events into PostgreSQL. Returns how many were new.
//
// Safe to repeat and safe to interrupt: an event and its effect on `jobs`
// commit together, and the event's sequence number is the primary key.
export async function copyOnce(pool: Pool, engine: EngineClient, limit = 1000): Promise<number> {
  return inTransaction(pool, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(710002)"); // one copier at a time
    const state = await c.query("SELECT log_id FROM copy_state");
    const max = await c.query("SELECT coalesce(max(seq), 0)::int8 AS seq FROM events");
    const after = Number(max.rows[0].seq);
    let page = await engine.events(after, limit);

    // A different log, or one that is shorter than our copy, means the engine's
    // data was replaced. The log is the truth, so throw our copy away.
    if (state.rows[0]?.log_id !== page.log_id || after > page.last_seq) {
      await c.query("TRUNCATE events, jobs, copy_state");
      await c.query("INSERT INTO copy_state (log_id) VALUES ($1)", [page.log_id]);
      if (after > 0) page = await engine.events(0, limit);
    }

    // Messages for webhooks go out once per event, also after a rebuild.
    const cursor = await c.query(
      "SELECT seq::float8 AS seq, base::float8 AS base FROM webhook_cursor WHERE log_id = $1",
      [page.log_id],
    );
    const reported = cursor.rows[0]?.seq ?? 0;

    let copied = 0;
    for (const e of page.events) {
      const inserted = await c.query(
        `INSERT INTO events (seq, type, job_id, data, at)
         VALUES ($1, $2, $3, $4, to_timestamp($5::float8 / 1000))
         ON CONFLICT (seq) DO NOTHING`,
        [e.seq, e.type, e.job_id, e.data, e.data.at],
      );
      if (inserted.rowCount === 0) continue;
      await applyToJobs(c, e);
      if (e.seq > reported) await enqueue(c, e, page.log_id, cursor.rows[0]?.base ?? 0);
      ++copied;
    }
    const last = page.events.at(-1)?.seq ?? 0;
    if (last > reported)
      await c.query(
        "INSERT INTO webhook_cursor (log_id, seq) VALUES ($1, $2) ON CONFLICT (log_id) DO UPDATE SET seq = $2",
        [page.log_id, last],
      );
    return copied;
  });
}

async function applyToJobs(c: Client, e: EngineEvent): Promise<void> {
  if (e.job_id === "engine") return; // pause, resume, settings
  const d = e.data;
  if (e.type === "CREATED") {
    const p = d.payload;
    await c.query(
      `INSERT INTO jobs (id, key, user_id, state, order_id, amount_cents, currency, reason,
                         simulate, created_at, updated_at, last_seq, business_id, payment_reference, type)
       VALUES ($1, $2, $3, 'PENDING', $4, $5, $6, $7, $8,
               to_timestamp($9::float8 / 1000), to_timestamp($9::float8 / 1000), $10,
               coalesce($11, (SELECT id FROM businesses WHERE home)), $12, coalesce($13, 'refund'))`,
      [
        e.job_id,
        d.key,
        p.user_id,
        p.order_id,
        p.amount_cents,
        p.currency,
        p.reason,
        p.simulate,
        d.at,
        e.seq,
        p.platform_id,
        p.payment_reference,
        p.type,
      ],
    );
    // submitJob() has counted this job already, except when the database was
    // restored from a backup that is a little older than the log.
    if (movesMoney(p.type ?? "refund"))
      await c.query(
        `INSERT INTO reservations (key, business_id, order_id, currency, amount_cents, type, at)
         SELECT $1, id, $2, $3, $4, $5, to_timestamp($6::float8 / 1000) FROM businesses
         WHERE CASE WHEN $7::bigint IS NULL THEN home ELSE id = $7 END
         ON CONFLICT DO NOTHING`,
        [d.key, p.order_id, p.currency, p.amount_cents, p.type ?? "refund", d.at, p.platform_id],
      );
    return;
  }
  // A cancelled job no longer counts towards the limits of the business.
  if (e.type === "CANCELLED")
    await c.query(
      "UPDATE reservations SET released = true WHERE key = (SELECT key FROM jobs WHERE id = $1)",
      [e.job_id],
    );
  // Fields that an event does not mention keep their old value. The rules match
  // JobStore::apply() in the engine.
  await c.query(
    `UPDATE jobs SET
       state       = CASE $2 WHEN 'RECOVERED' THEN 'UNKNOWN'
                             WHEN 'REQUEUED' THEN CASE WHEN maybe_paid THEN 'UNKNOWN' ELSE 'PENDING' END
                             ELSE $2 END,
       attempts    = coalesce($3, attempts),
       failures    = CASE WHEN $2 = 'REQUEUED' THEN 0 ELSE coalesce($4, failures) END,
       lookups     = CASE WHEN $2 IN ('REQUEUED', 'RUNNING') THEN 0 ELSE coalesce($5, lookups) END,
       maybe_paid  = CASE WHEN $2 = 'RECOVERED' THEN true ELSE coalesce($6, maybe_paid) END,
       payment_id  = coalesce($7, payment_id),
       last_error  = CASE WHEN $2 = 'DONE' THEN NULL ELSE coalesce($8, last_error) END,
       next_run_at = to_timestamp($9::float8 / 1000),
       updated_at  = to_timestamp($10::float8 / 1000),
       last_seq    = $11
     WHERE id = $1`,
    [
      e.job_id,
      e.type,
      d.attempt,
      d.failures,
      d.lookup,
      d.maybe_paid,
      d.payment_id,
      d.error,
      d.next_run_ms,
      d.at,
      e.seq,
    ],
  );
}

// Empties the copy and fills it again from the engine's log. Returns what the
// events looked like before and after, up to the last one copied before.
export async function rebuildCopy(pool: Pool, engine: EngineClient) {
  await engine.health(); // do not empty anything while the engine cannot refill it
  const max = await pool.query("SELECT coalesce(max(seq), 0)::int8 AS seq FROM events");
  const fingerprint = async () => {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS events, count(DISTINCT job_id) FILTER (WHERE job_id <> 'engine')::int AS jobs,
              md5(coalesce(string_agg(md5(seq || type || job_id || data::text), '' ORDER BY seq), '')) AS md5
       FROM events WHERE seq <= $1`,
      [max.rows[0].seq],
    );
    return rows[0] as { events: number; jobs: number; md5: string };
  };
  const before = await fingerprint();
  const started = Date.now();
  await pool.query("TRUNCATE events, jobs, copy_state");
  while ((await copyOnce(pool, engine)) > 0);
  const after = await fingerprint();
  return { before, after, identical: before.md5 === after.md5, ms: Date.now() - started };
}

export interface EngineStatus {
  up: boolean;
  since: number; // when it last went up or down, as this API saw it
  lastDowntimeMs: number | null;
  restartsSeen: number;
  health: Health | null; // from the most recent start
}

// Runs copyOnce forever and keeps track of whether the engine is alive.
// Emits "change" when there is something new to show.
export class Copier extends EventEmitter {
  status: EngineStatus = {
    up: false,
    since: Date.now(),
    lastDowntimeMs: null,
    restartsSeen: 0,
    health: null,
  };
  private stopped = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly engine: EngineClient,
    private readonly intervalMs = 150,
  ) {
    super();
  }

  start(): void {
    this.loop = this.run();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    await this.loop;
  }

  async checkHealth(): Promise<boolean> {
    try {
      const health = await this.engine.health();
      const previous = this.status;
      const restarted = previous.health !== null && previous.health.boot_id !== health.boot_id;
      if (!previous.up || restarted) {
        const now = Date.now();
        this.status = {
          up: true,
          since: now,
          lastDowntimeMs: previous.health && !previous.up ? now - previous.since : null,
          restartsSeen: previous.restartsSeen + (restarted ? 1 : 0),
          health,
        };
        this.emit("change");
      }
      return true;
    } catch {
      this.markDown();
      return false;
    }
  }

  markDown(): void {
    if (!this.status.up) return;
    this.status = { ...this.status, up: false, since: Date.now() };
    this.emit("change");
  }

  private async run(): Promise<void> {
    while (!this.stopped) {
      try {
        if (await this.checkHealth())
          while (!this.stopped && (await copyOnce(this.pool, this.engine)) > 0) this.emit("change");
      } catch (err) {
        console.error("copying events failed, will retry:", (err as Error).message);
      }
      await new Promise((resolve) => setTimeout(resolve, this.intervalMs));
    }
  }
}
