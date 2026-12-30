# Connect your app

New here? [quickstart.md](quickstart.md) is one page. This is the rest.

The running site has the same guide with copyable code under `/developers`, and a
machine-readable description at `/v1/openapi.json`.

## Send jobs

`POST /v1/jobs` with `Authorization: Bearer lgn_...` and an `Idempotency-Key`. The key names
the job: use something from your own database, such as the return's ID. Sending the same key
and data again returns the same job. The same key with other data is refused.

| Field | |
|---|---|
| `type` | `refund`, `payment`, `order` or `message` |
| `order_id` | Your own number, up to 64 letters, digits and `- _ . #` |
| `amount_minor`, `currency` | Needed for a refund and a payment. In the smallest unit: 49900 paise is ₹499.00. The older names `amount_cents` and `order_total_cents` still work. |
| `note` | Up to 200 characters. For a message, its text. |
| `order_total_minor` | What the order costs. All its refunds, or all its payments, together can never be more. |
| `payment_reference` | ID of the original payment at your payment company |

**Put no names, phone numbers or card details into a job.** The engine's log is never
deleted. Your own service can look up the customer from `order_id`.

| Request | |
|---|---|
| `GET /v1/jobs/{id}` | The newest status, and a `timeline` that can be a moment behind |
| `GET /v1/jobs` | Search: `order_id`, `type`, `status`, `from`, `to`, `limit`, `before`. Can be a moment behind. |
| `POST /v1/jobs/{id}/retry` | After `needs_attention`. It stays the same job. |
| `POST /v1/jobs/{id}/cancel` | While nothing can have happened yet |

There are helpers for [C++](../../web/public/sdk/lognity.hpp), [Node](../../web/public/sdk/lognity.mjs)
and [Python](../../web/public/sdk/lognity.py). They send again by themselves when no clear
answer comes. Every other language can use `/v1/openapi.json`.

`/v1/refunds` is the older address. It still works, for refunds only, and in its older words
(`paid` instead of `done`). A key means the same job at both addresses.

## Webhooks

Lognity sends `job.created`, `job.done`, `job.needs_attention` and `job.cancelled`:

```json
{ "id": "evt_...", "type": "job.done", "sequence": 41, "created_at": "...",
  "data": { "job": { "id": "job-17", "type": "refund", "status": "done", "order_id": "ORD-1042" } } }
```

`data.job` has the same fields as `GET /v1/jobs/{id}`, without the timeline. The header is
`Lognity-Signature: t=<seconds>,v1=<hex>`, where `v1` is HMAC-SHA256 over `<t>.<body>` with
the address's secret. `readWebhook()` for Node and Python checks it, and refuses messages
older than 5 minutes. The C++ helper has no such function: a C++ program can ask with
`wait()` or `get()`.

- Answer 2xx within 10 seconds. Otherwise it comes again after 10 s, 1 min, 5 min,
  30 min, 2 h, 6 h, 12 h and 12 h. After that it is marked failed, and an admin can send
  it again.
- A message can arrive twice and out of order. Remember `id`, and let the highest
  `sequence` win.

## Refund links and the widget

`POST /v1/refund_links` answers with a `url`. It works for that one order and amount.
Open it, email it, or show it on your page:

```html
<script src="https://refunds.example/embed.js" defer></script>
<lognity-refund link="https://refunds.example/r/..."></lognity-refund>
```

List your site under your business's allowed sites first. Whoever has a link can claim
that refund, so send it only to the customer.

**The refund goes to whatever your payment adapter does with it**, normally back to the
original payment. The page does not ask for bank details.

## Razorpay (test mode)

[adapters/razorpay](../../adapters/razorpay/README.md) sends refunds to a Razorpay test
account.

## Another payment, order or message service

Out of the box a simulator plays all of them: it only writes down what it was asked to do. To use another one, write a small
service and point `PROVIDER_HOST` and `PROVIDER_PORT` at it. It must stay on the private
network.

| Request | Answer |
|---|---|
| `POST /payments`, headers `Idempotency-Key` and `X-Job-Id`, body: the job, with its `type` (none means refund) | 200 or 201 `{"payment_id": "..."}`: paid. 503 or 429: **surely** not paid. Other 4xx: refused for good. Anything else: unclear. |
| `GET /payments/lookup`, headers `Idempotency-Key` and `X-Payment-Reference` | 200 `{"payment_id": "..."}`: yes. 404 `{"status": "NOT_FOUND"}`: no. |

Four rules decide whether money is safe:

1. Pass the key on as the payment company's own idempotency key, and also save it on the
   refund there (Stripe: `metadata`, Razorpay: `notes`), so the lookup can find it later.
   Payment companies forget idempotency keys after a while.
2. Answer 503 only when no money can have moved. When in doubt, answer 502.
3. When the engine is killed, its last call may still be on its way. Do not answer "not
   found" for a key while a call with that key is running. The crash check of the Razorpay
   adapter found this mistake in its first version.
4. Refuse a `type` you do not handle with 422, so that a message never becomes a refund.

The dashboard also reads `GET /ledger` and `GET /behaviour` from this service. Without
them, the Payment records and Simulator pages show an error and refunds still work.
