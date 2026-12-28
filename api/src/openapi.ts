import { CURRENCIES, STATUSES, TYPES } from "./job.js";
import { REFUND_STATUS } from "./refund.js";

const text = { type: "string" };
const maybe = { type: ["string", "null"] };
const time = { type: "string", format: "date-time" };
const cents = {
  type: "integer",
  minimum: 1,
  maximum: 10_000_000,
  description: "In the smallest unit, such as paise: 49900 is 499.00. The older name amount_cents works too.",
};
const order = { type: "string", maxLength: 64, example: "ORD-1042" };
const currency = { type: "string", enum: CURRENCIES };
const note = {
  type: "string",
  maxLength: 200,
  description:
    "A few words, or the text of a message. The log is never deleted, so leave out names, phone numbers and card details.",
};
const paymentReference = {
  type: "string",
  description: "ID of the original payment at your payment company",
};
const total = {
  type: "integer",
  description:
    "What the order costs. Refunds of one order, or payments for it, can then never add up to more. The older name order_total_cents works too.",
};
const type = { type: "string", enum: TYPES };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: object) => ({ content: { "application/json": { schema } } });
const object = (properties: object, required?: string[]) => ({
  type: "object",
  ...(required && { required }),
  properties,
});
const failure = (description: string) => ({ description, ...json(ref("Error")) });
const id = { name: "id", in: "path", required: true, schema: { type: "string", example: "job-7" } };
const query = (name: string, schema: object, description?: string) => ({
  name,
  in: "query",
  schema,
  ...(description && { description }),
});

const filters = (statuses: readonly string[]) => [
  query("order_id", order),
  query("status", { type: "string", enum: statuses }),
  query("from", time, "Created at this moment or later"),
  query("to", time, "Created before this moment"),
  query("limit", { type: "integer", maximum: 100, default: 20 }),
  query("before", text, "The last ID of the page before"),
];
// The same five requests exist for jobs and, in their older shape, for refunds.
const collection = (
  path: string,
  one: string,
  schema: string,
  input: object,
  required: string[],
  list: object[],
  old: boolean,
) => {
  const answer = (description: string) => ({ description, ...json(ref(schema)) });
  const mark = old && { deprecated: true };
  return {
    [`/${path}`]: {
      post: {
        summary: `Create a ${one}`,
        ...mark,
        parameters: [
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string", pattern: "^[A-Za-z0-9_-]{8,100}$" },
            description: `Names this ${one}. Sending it again returns the same one.`,
          },
        ],
        requestBody: { required: true, ...json(object(input, required)) },
        responses: {
          201: answer("Created, and saved on disk"),
          200: answer("This key was used before. Here is what it made."),
          400: failure("Something is missing or wrong"),
          409: failure("The key was used with other data"),
          422: failure("Over the daily limit or the order total"),
          503: failure("No clear answer. Send the same request again with the same key."),
        },
      },
      get: {
        summary: `List them, newest first`,
        ...mark,
        parameters: list,
        responses: {
          200: {
            description: "One page",
            ...json(object({ [path]: { type: "array", items: ref(schema) }, has_more: { type: "boolean" } })),
          },
        },
      },
    },
    [`/${path}/{id}`]: {
      get: {
        summary: `Read one ${one}`,
        ...mark,
        parameters: [id],
        responses: { 200: answer(`The ${one}`), 404: failure("Not found") },
      },
    },
    [`/${path}/{id}/cancel`]: {
      post: {
        summary: "Cancel, while nothing can have happened yet",
        ...mark,
        parameters: [id],
        responses: { 200: answer(`The ${one}`), 409: failure("Too late") },
      },
    },
    [`/${path}/{id}/retry`]: {
      post: {
        summary: "Try again after needs_attention, with the same key",
        ...mark,
        parameters: [id],
        responses: { 200: answer(`The ${one}`), 409: failure("It has not given up") },
      },
    },
  };
};
const old = {
  type: ["integer", "null"],
  deprecated: true,
  description: "The older name of amount_minor. It has the same value.",
};
const amount = { ...cents, type: ["integer", "null"] };
const both = {
  idempotency_key: text,
  attempts: { type: "integer" },
  last_error: maybe,
  created_at: time,
  updated_at: time,
};

export const openapi = (server: string) => ({
  openapi: "3.1.0",
  info: {
    title: "Lognity API",
    version: "1.2.0",
    description:
      "Refunds, payments, orders and messages that are done once, even when servers fail half-way. Test mode: no real money moves.",
  },
  servers: [{ url: `${server}/v1` }],
  security: [{ key: [] }],
  paths: {
    "/me": {
      get: {
        summary: "Check an API key",
        responses: { 200: { description: "Which business this key belongs to" }, 401: failure("Bad key") },
      },
    },
    ...collection(
      "jobs",
      "job",
      "Job",
      {
        type,
        order_id: order,
        amount_minor: { ...cents, description: `${cents.description}. Needed for a refund and a payment.` },
        currency,
        note,
        payment_reference: paymentReference,
        order_total_minor: total,
      },
      ["type", "order_id"],
      [query("type", type), ...filters(STATUSES)],
      false,
    ),
    ...collection(
      "refunds",
      "refund",
      "Refund",
      {
        order_id: order,
        amount_minor: cents,
        currency,
        reason: note,
        payment_reference: paymentReference,
        order_total_minor: total,
      },
      ["order_id", "amount_minor", "currency"],
      filters(Object.keys(REFUND_STATUS)),
      true,
    ),
    "/refund_links": {
      post: {
        summary: "Make a page where one customer claims one refund",
        requestBody: {
          required: true,
          ...json(
            object(
              {
                order_id: order,
                amount_minor: cents,
                currency,
                payment_reference: paymentReference,
                order_total_minor: total,
                expires_in_hours: { type: "integer", default: 168, maximum: 2160 },
              },
              ["order_id", "amount_minor", "currency"],
            ),
          ),
        },
        responses: {
          201: { description: "The link", ...json(object({ id: text, url: text, expires_at: time })) },
        },
      },
    },
  },
  components: {
    securitySchemes: { key: { type: "http", scheme: "bearer" } },
    schemas: {
      Job: object({
        id: text,
        type,
        status: { type: "string", enum: STATUSES },
        order_id: order,
        amount_minor: amount,
        amount_cents: old,
        currency: { type: ["string", "null"] },
        note,
        payment_reference: maybe,
        result_id: {
          ...maybe,
          description: "What the service that did it calls it, such as the payment's ID",
        },
        ...both,
        timeline: {
          type: "array",
          description: "Only when you read one job. A moment behind the status.",
          items: object({ at: time, event: text, text, error: text, next_try_at: time }),
        },
      }),
      Refund: object({
        id: text,
        status: { type: "string", enum: Object.keys(REFUND_STATUS) },
        order_id: order,
        amount_minor: cents,
        amount_cents: old,
        currency,
        reason: note,
        payment_reference: maybe,
        payment_id: maybe,
        ...both,
      }),
      Error: object({ code: text, error: text, next: { type: "string", description: "What to do now" } }),
    },
  },
});
