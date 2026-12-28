import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { Client, Pool } from "./db.js";
import type { EngineEvent } from "./engine.js";
import { jobFromRow } from "./job.js";
import { signature, webhookSecret } from "./secrets.js";

export const EVENT_TYPES: Record<string, string> = {
  CREATED: "job.created",
  DONE: "job.done",
  DEAD: "job.needs_attention",
  CANCELLED: "job.cancelled",
};

// Seconds to wait after each failed try, about a day and a half in total.
const WAITS = [10, 60, 300, 1800, 7200, 21_600, 43_200, 43_200];
const LEASE_SECONDS = 60; // a sender that dies gives its messages back after this
const TIMEOUT_MS = 10_000;
const MAX_IN_FLIGHT = 40;

// Writes one message per endpoint of the business that owns the job. Runs in the
// transaction that copies the event.
export async function enqueue(c: Client, e: EngineEvent, logId: string, base = 0): Promise<void> {
  const type = EVENT_TYPES[e.type];
  if (!type) return;
  const { rows } = await c.query("SELECT * FROM jobs WHERE id = $1", [e.job_id]);
  if (!rows[0]) return;
  const id = `evt_${logId.replace(/[^A-Za-z0-9]/g, "").slice(0, 12)}_${e.seq}`;
  const body = JSON.stringify({
    id,
    type,
    sequence: base + e.seq, // messages can arrive out of order; the highest number is the newest
    created_at: new Date(e.data.at).toISOString(),
    data: { job: jobFromRow(rows[0]) },
  });
  await c.query(
    `INSERT INTO webhook_deliveries (endpoint_id, event_id, type, body)
     SELECT id, $2, $3, $4 FROM webhook_endpoints WHERE business_id = $1
     ON CONFLICT DO NOTHING`,
    [rows[0].business_id, id, type, body],
  );
}

// Addresses that belong to this machine or its private network. Without this
// check, a webhook could be used to reach the engine or a cloud metadata server.
const inside = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  inside.addSubnet(net, bits, "ipv4");
const outside6 = new BlockList(); // public IPv6 is 2000::/3; the rest is special
outside6.addSubnet("2000::", 3, "ipv6");
for (const [net, bits] of [
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2001::", 32],
] as const)
  inside.addSubnet(net, bits, "ipv6");

export function isPublicAddress(ip: string): boolean {
  if (isIP(ip) === 4) return !inside.check(ip, "ipv4");
  return isIP(ip) === 6 && outside6.check(ip, "ipv6") && !inside.check(ip, "ipv6");
}

// Messages to this address are kept in Lognity instead of being sent, so that
// people can see one before they have a server for it.
export const TEST_INBOX = "inbox:test";

export function urlProblem(text: string, allowLocal: boolean): string | null {
  if (text === TEST_INBOX) return null;
  const url = URL.parse(text);
  if (!url || !["http:", "https:"].includes(url.protocol))
    return "enter a full address such as https://shop.example/webhooks";
  if (url.username || url.password) return "the address must not contain a password";
  if (allowLocal) return null;
  if (url.protocol !== "https:") return "the address must start with https://";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    (isIP(host) && !isPublicAddress(host)) ||
    /(^|\.)(localhost|local|internal)\.?$/.test(host) ||
    !/[.:]/.test(host)
  )
    return "the address must be on the public internet";
  return null;
}

// Looks the name up once and connects to exactly that address, so the name
// cannot point somewhere else a moment later.
export const publicOnly = (resolve = dnsLookup): typeof dnsLookup =>
  ((host: string, options: any, done: any) =>
    resolve(host, { ...options, all: true }, (err: Error | null, list: LookupAddress[]) => {
      if (err) return done(err);
      if (list.length === 0 || list.some((a) => !isPublicAddress(a.address)))
        return done(new Error("the address is not on the public internet"));
      if (options.all) done(null, list);
      else done(null, list[0]!.address, list[0]!.family);
    })) as any;

export function post(
  url: string,
  body: string,
  headers: Record<string, string>,
  allowLocal: boolean,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const problem = urlProblem(url, allowLocal);
    if (problem) return reject(new Error(problem));
    const req = (url.startsWith("https:") ? https : http).request(url, {
      method: "POST",
      agent: false,
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), ...headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(!allowLocal && { lookup: publicOnly() as any }),
    });
    // Only the status matters. Redirects are not followed.
    req.on("response", (res) => {
      res.destroy();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", (err) =>
      reject(
        err.name === "AbortError" || err.name === "TimeoutError"
          ? new Error("no answer within 10 seconds")
          : err,
      ),
    );
    req.end(body);
  });
}

export class WebhookSender {
  private inFlight = new Set<Promise<void>>();
  private stopped = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly master: string,
    private readonly allowLocal: boolean,
    private readonly onChange: () => void = () => {},
  ) {}

  start(): void {
    this.loop = (async () => {
      let cleaned = 0;
      while (!this.stopped) {
        try {
          if (Date.now() - cleaned > 3_600_000) {
            cleaned = Date.now();
            await this.pool.query(
              "DELETE FROM webhook_deliveries WHERE state <> 'waiting' AND created_at < now() - interval '30 days'",
            );
          }
          if ((await this.sendDue()) > 0) continue;
        } catch (err) {
          console.error("sending webhooks failed, will retry:", (err as Error).message);
        }
        await new Promise((r) => setTimeout(r, 400));
      }
    })();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    await this.loop;
    await this.idle();
  }
  idle = () => Promise.all(this.inFlight);

  // Starts every message that is due. Returns how many it started.
  async sendDue(): Promise<number> {
    const room = MAX_IN_FLIGHT - this.inFlight.size;
    if (room <= 0) return 0;
    const { rows } = await this.pool.query(
      `UPDATE webhook_deliveries d
       SET attempts = attempts + 1, next_at = now() + make_interval(secs => $2)
       FROM webhook_endpoints e
       WHERE e.id = d.endpoint_id AND d.id IN (
         SELECT id FROM webhook_deliveries WHERE state = 'waiting' AND next_at <= now()
         ORDER BY next_at LIMIT $1 FOR UPDATE SKIP LOCKED)
       RETURNING d.id, d.event_id, d.type, d.body, d.attempts, e.id AS endpoint_id, e.url, e.secret_version`,
      [room, LEASE_SECONDS],
    );
    for (const d of rows) {
      const work = this.send(d).catch((err: Error) =>
        console.error("webhook result not saved:", err.message),
      );
      this.inFlight.add(work);
      void work.finally(() => this.inFlight.delete(work));
    }
    return rows.length;
  }

  private async send(d: any): Promise<void> {
    let status: number | null = null;
    let error: string | null = null;
    try {
      const secret = webhookSecret(this.master, Number(d.endpoint_id), d.secret_version);
      status =
        d.url === TEST_INBOX
          ? 200
          : await post(
              d.url,
              d.body,
              {
                "user-agent": "Lognity-Webhooks/1",
                "lognity-signature": signature(secret, d.body),
                "lognity-event": d.type,
                "lognity-event-id": d.event_id,
              },
              this.allowLocal,
            );
      if (status < 200 || status > 299) error = `answered HTTP ${status}`;
    } catch (err) {
      error = (err as Error).message.slice(0, 200) || "could not connect";
    }
    const wait = WAITS[d.attempts - 1];
    await this.pool.query(
      `UPDATE webhook_deliveries SET last_status = $2, last_error = $3, state = $4,
         delivered_at = CASE WHEN $4 = 'delivered' THEN now() END,
         next_at = now() + make_interval(secs => $5) WHERE id = $1`,
      [d.id, status, error, !error ? "delivered" : wait === undefined ? "failed" : "waiting", wait ?? 0],
    );
    this.onChange();
  }
}
