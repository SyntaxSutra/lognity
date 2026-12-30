# API

This is the dashboard's own API. **Other apps use `/v1`**, described in
[connect.md](connect.md).

All paths start with `/api`. Log in first; the session is a cookie. Errors look like
`{ "error": "what went wrong" }`.

Everything you read or change belongs to one business. Name it in the header
`Lognity-Business: <id>`; `GET /me` lists yours. Without the header it is your only one, or
the answer is 400 `which_business`. A business you are not in answers 403 `not_member`,
whether it exists or not.

## Jobs

`POST /jobs` with an `Idempotency-Key` header of 8 to 100 characters. Operator.

```json
{ "type": "refund", "order_id": "ORD-1", "amount_minor": 49900, "currency": "INR", "note": "Damaged" }
```

| Status | Meaning |
|---|---|
| 201 | Created, and saved on disk |
| 200 | This key was used before with the same data. Here is that job. |
| 409 | This key was used before with different data |
| 503 | The engine did not answer. Send the same request with the same key. |
| 507 | The engine's disk is almost full |

| Request | Role | |
|---|---|---|
| `GET /jobs?q&type&state&days&from&to&sort&dir&page` | viewer | `state` takes a comma-separated list. `sort`: `created_at`, `updated_at`, `amount_cents`, `attempts`. `from` and `to` are moments such as `2026-12-25T00:00:00Z`; `to` itself is not included |
| `GET /jobs/:id` | viewer | The job and all its events |
| `POST /jobs/:id/retry` | operator | Only from `DEAD`. Keeps the key. |
| `POST /jobs/:id/cancel` | operator | Only while nothing can have happened, else 409 |

## Reading

| Request | |
|---|---|
| `GET /overview?days=` | Counts, newest jobs, p50, p95, p99 of 24 hours. `days`: moments between which jobs are counted, with commas |
| `GET /events?type&job&before` | The log, newest first, 50 at a time |
| `GET /ledger?q` | The provider's payments, compared with our log |
| `GET /status` | Engine state and notifications |
| `GET /stream` | Server-Sent Events: `change` when something is new |

## Admin

| Request | Body |
|---|---|
| `GET /admin/users`, `PUT /admin/users/:id/role` | `role` |
| `POST /auth/login` | Answers `{"second": true}` when a code is needed. Then `POST /auth/second` with `code` |
| `POST /auth/second/start`, `/confirm`, `/codes`, `/off` | Turn the second step on, new recovery codes, off |
| `POST /auth/forgot` | `email`. Always the same answer. 404 when the server sends no emails |
| `DELETE /admin/users/:id`, `POST /admin/users/:id/reset` | The second answers with a link for a new password |
| `POST /admin/invites` | `role`. Answers with a link |
| `GET`, `PUT /business` | `name`, `brand_color`, `allowed_origins`, `daily_limit_cents` |
| `POST /business/enable` and `/disable` | |
| `POST /business/keys`, `DELETE .../keys/:key` | `name`, `can_write` |
| `POST /business/webhooks`, `DELETE .../webhooks/:hook` | `url` |
| `POST .../webhooks/:hook/test` and `/new-secret` | |
| `POST /business/deliveries/:delivery/resend` | |
| `POST /business/links` | As `POST /v1/refund_links` |
| `GET /admin/audit` | |

## Owner of the server

One server can hold many businesses. These requests touch all of them, so only the person
with the first account may send them.

| Request | Body |
|---|---|
| `POST /businesses` | `name`. You become its admin. |
| `POST /admin/pause`, `POST /admin/resume` | |
| `PUT /admin/settings` | `workers`, `max_failures`, `backoff_base_ms`, `backoff_cap_ms` |
| `POST /admin/rebuild` | Answers with fingerprints from before and after |
| `GET /system` | Engine metrics of the last 15 minutes |
| `PUT /provider`, `POST /demo/kill` (demo mode) | `available`, `latency_ms`, `fail_percent`, `delay_percent`, `drop_percent` |

## Demo mode, operator

| Request | Body |
|---|---|
| `POST /lab`, then `GET /lab` for the steps | `scenario`: a name from [failure-model.md](../design/failure-model.md), `timeout`, `lost_reply`, `double_click` or `plain` |

## Help for people

| Request | Answer |
|---|---|
| `GET /health` (no login) | `ok`, and for `website`, `database`, `engine` and `payments` whether each answers |
| `GET /checklist` | Which steps of the setup have worked |
| `GET /status` | Among others `alert`: set when 3 or more jobs failed in 15 minutes |

A webhook with the address `inbox:test` keeps its messages in Lognity instead of sending them.

## Engine

On a private port, without a login: `POST /jobs`, `GET /jobs/{id}`,
`POST /jobs/{id}/retry` and `/cancel`, `GET /events?after&limit`, `GET /stats`,
`GET /metrics` (Prometheus format), `GET /healthz` (process is up), `GET /readyz`
(accepts work), `POST /admin/pause` and `/resume`, `PUT /admin/settings`.
