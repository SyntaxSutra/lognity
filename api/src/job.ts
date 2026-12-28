// The shape of a job that a connected app sees. It hides the engine's own
// states and field names, so those can change without breaking anyone.
import { z } from "zod";
import type { EngineEvent } from "./engine.js";

export const TYPES = ["refund", "payment", "order", "message"] as const;
export type JobType = (typeof TYPES)[number];
export const movesMoney = (type: string) => type === "refund" || type === "payment";

export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "AUD", "CAD"] as const;
export const SIMULATIONS = ["fail_twice", "always_fail", "lose_reply", "slow"] as const;

export const orderId = z
  .string()
  .regex(/^[A-Za-z0-9_.#-]{1,64}$/, "use up to 64 letters, digits and - _ . #");
export const cents = z.int().min(1).max(10_000_000);
export const currency = z.enum(CURRENCIES);
export const paymentReference = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,100}$/, "use the payment's ID at your payment company")
  .optional();
export const note = z.string().trim().max(200).default("");
export const orderTotal = z.int().min(1).max(1_000_000_000).optional();
export const simulate = z.enum(SIMULATIONS).optional();

// amount_cents was the wrong word for paise. Both names work, and both make the same
// job: the log keeps the old one, and an app may change to the new one between two tries.
const NEW_NAMES = { amount_minor: "amount_cents", order_total_minor: "order_total_cents" };
export const withNewNames = <T extends z.ZodType>(schema: T) =>
  z.preprocess((body, ctx) => {
    if (typeof body !== "object" || body === null || Array.isArray(body)) return body;
    const out: Record<string, unknown> = { ...body };
    for (const [now, old] of Object.entries(NEW_NAMES)) {
      if (out[now] === undefined) continue;
      if (out[old] !== undefined && out[old] !== out[now]) {
        ctx.addIssue({ code: "custom", path: [now], message: `is not the same as ${old}. Send only ${now}` });
        return z.NEVER;
      }
      out[old] = out[now];
      delete out[now];
    }
    return out;
  }, schema);

export const JobInput = withNewNames(
  z
    .strictObject({
      type: z.enum(TYPES),
      order_id: orderId,
      amount_cents: cents.optional(),
      currency: currency.optional(),
      note,
      payment_reference: paymentReference,
      order_total_cents: orderTotal,
      simulate,
    })
    .superRefine((j, ctx) => {
      const missing = (field: string, message: string) =>
        ctx.addIssue({ code: "custom", path: [field], message });
      if (movesMoney(j.type) && j.amount_cents === undefined)
        missing("amount_cents", `a ${j.type} needs an amount`);
      else if (j.amount_cents !== undefined && !j.currency) missing("currency", "an amount needs a currency");
      else if (j.amount_cents === undefined && j.currency)
        missing("amount_cents", "a currency needs an amount");
      if (!movesMoney(j.type) && j.order_total_cents !== undefined)
        missing("order_total_cents", "works only for a refund or a payment");
    }),
);

// What the engine writes into its log.
export interface Payload {
  type?: JobType; // none means refund
  order_id: string;
  amount_cents?: number;
  currency?: string;
  reason: string;
  payment_reference?: string;
  simulate?: string;
}
// The engine compares requests with the same key letter by letter. A refund is
// written without a type, as it always was, so /jobs and /refunds are one thing.
export const toPayload = ({
  type,
  note,
  order_total_cents: _,
  ...rest
}: z.infer<typeof JobInput>): Payload => ({
  ...rest,
  reason: note,
  ...(type !== "refund" && { type }),
});

export const ClientKey = z
  .string("send an Idempotency-Key header")
  .regex(/^[A-Za-z0-9_-]{8,100}$/, "must be 8 to 100 letters, digits, dashes or underscores");
export const JobId = z.string().regex(/^job-\d{1,18}$/, "is not a job ID");

export const STATUS_STATES = {
  waiting: ["PENDING", "RETRY_WAIT"],
  processing: ["RUNNING", "UNKNOWN", "RECONCILING"],
  done: ["DONE"],
  needs_attention: ["DEAD"],
  cancelled: ["CANCELLED"],
};
export type JobStatus = keyof typeof STATUS_STATES;
export const STATUSES = Object.keys(STATUS_STATES) as [JobStatus, ...JobStatus[]];
export const statusOf = (state: string) => STATUSES.find((s) => STATUS_STATES[s].includes(state))!;

const ownKey = (key: string) => key.slice(key.indexOf(":") + 1);
const iso = (at: Date | number) => new Date(at).toISOString();

// From a row of the copy in PostgreSQL.
export const jobFromRow = (r: any) => ({
  id: r.id as string,
  type: (r.type ?? "refund") as JobType,
  status: statusOf(r.state),
  order_id: r.order_id as string,
  amount_minor: r.amount_cents == null ? null : Number(r.amount_cents), // in paise, cents, fils ...
  amount_cents: r.amount_cents == null ? null : Number(r.amount_cents), // its older name
  currency: (r.currency ?? null) as string | null,
  note: (r.reason ?? "") as string,
  payment_reference: (r.payment_reference ?? null) as string | null,
  result_id: (r.payment_id ?? null) as string | null, // what the service that did it calls it
  idempotency_key: ownKey(r.key),
  attempts: r.attempts as number,
  last_error: (r.last_error ?? null) as string | null,
  created_at: iso(r.created_at),
  updated_at: iso(r.updated_at),
});
// The engine's answer, in the shape of a row.
export const rowOf = (j: any) => ({ ...j.payload, ...j, created_at: j.created_ms, updated_at: j.updated_ms });
export const jobFromEngine = (j: any) => jobFromRow(rowOf(j));

const STEPS: Record<string, [event: string, text: string]> = {
  CREATED: ["created", "Saved, before you got an answer"],
  RUNNING: ["started", "Asked the service to do it"],
  UNKNOWN: ["unclear", "No clear answer, so it may have been done"],
  RECONCILING: ["checking", "Asked the service if it was already done"],
  RETRY_WAIT: ["retry_later", "It did not work. It is tried again after a pause"],
  RECOVERED: ["interrupted", "The server stopped and came back. It asks before it does anything"],
  DONE: ["done", "Done"],
  DEAD: ["needs_attention", "Lognity stopped trying"],
  REQUEUED: ["retried", "Somebody asked for another try"],
  CANCELLED: ["cancelled", "Cancelled before it started"],
};
export const timelineStep = (e: Pick<EngineEvent, "type" | "data">) => {
  const [event, text] = STEPS[e.type] ?? [e.type.toLowerCase(), e.type];
  return {
    at: iso(e.data.at),
    event,
    text:
      e.type === "DONE" && e.data.by_lookup
        ? "Done. It had already happened, so nothing was done twice"
        : text,
    ...(e.data.error && { error: e.data.error as string }),
    ...(e.data.next_run_ms && { next_try_at: iso(e.data.next_run_ms) }),
  };
};
