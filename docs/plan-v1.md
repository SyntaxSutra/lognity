# Version 1 plan

Status: approved. **Steps 1 to 4 are built and tested, except Docker, which is not installed here.**
The table below shows how things were before step 1.

## What exists, and what is missing

| Your spec | Today | To do |
|---|---|---|
| Engine: log, workers, snapshots, retries, check before retry | Built and tested | One more test with a protection turned off |
| Separate fake payment service | Built | Accept all four kinds of action |
| Refunds, fee payments, orders, messages | **Refunds only** | Add a job type |
| Separate data for each business | API keys are separate. **Dashboard staff see every business** | Members per business, checked on every request |
| Same key and data: same job. Different data: rejected | Built and tested | |
| Login, roles, signed webhooks | Built and tested | |
| Webhooks cannot reach private addresses | Built, with tests for private addresses and redirects | Add a test for a name that changes its address (DNS trick) |
| Three screens, playground, tour, checklist, health check | Built | New look; one chart on Home |
| Quick start with C++ and curl | curl, PowerShell, Node, Python | Add C++, shorten to one page |
| Browser tests | **None** (checked by hand) | Playwright |
| Dependency and secret scan | npm checked by hand | Run in CI |
| Docker Compose, one command | Written, **never run** | Run it, fix it |
| Ready to deploy | HTTPS, backup and deploy guide are there. Docker has not run yet | Step 4 |
| Not in version 1: CSV, extra charts | Exist under Advanced tools | Remove |

## Data model

One line per table. **New** marks what this plan adds.

| Table | Holds |
|---|---|
| `users` | Email, password hash (argon2id) |
| `sessions` | Login token hash, expiry |
| `businesses` | Name, daily limit (today called `platforms`) |
| `members` **new** | user + business + role: viewer, operator or admin |
| `invites` | Token hash, role, **new:** which business |
| `api_keys` | Business, key hash, first characters, last used, revoked |
| `jobs` | Business, **new:** type, order ID, amount (may be empty), state, attempts, last error |
| `events` | Every step of every job, copied from the engine's log |
| `webhook_endpoints`, `webhook_deliveries` | Business, address; messages, tries, last error |
| `audit_log` | Who did what, **new:** in which business |

The engine's log on disk is the truth. PostgreSQL is a copy for searching.

How a job moves:

    Waiting -> Processing -> Done
                  |
                  +-> no clear answer: ask first, then decide
                  +-> failed: Waiting, a longer pause each time
                  +-> too many failures: Needs attention -> Retry -> Waiting

`Cancelled` is a fifth label, for a job that somebody stops before it starts.

## API

Header on each request: `Authorization: Bearer <key>`. Creating also needs `Idempotency-Key`.

| Request | Does |
|---|---|
| `POST /v1/jobs` | Creates a job. 201 new, 200 same key and data, 409 same key with other data |
| `GET /v1/jobs/{id}` | One job with its timeline |
| `GET /v1/jobs?order_id=&status=&from=&to=` | Search |
| `POST /v1/jobs/{id}/retry` | Safe retry, still the same job |
| `POST /v1/jobs/{id}/cancel` | Stops a job that has not started |

    POST /v1/jobs
    { "type": "refund", "order_id": "ORD-1042", "amount_cents": 49900, "currency": "INR" }

    { "id": "job-17", "status": "waiting", "type": "refund", "order_id": "ORD-1042", ... }

- `type` is `refund`, `payment`, `order` or `message`. An amount is needed for the first two.
- `status` is `waiting`, `processing`, `done`, `needs_attention` or `cancelled`.
- Webhooks: `job.created`, `job.done`, `job.needs_attention`, `job.cancelled`, signed.
- Errors: `{ "code": "key_reused", "error": "...", "next": "what to do" }`.
- `/v1/refunds` keeps working, so the example shop and the widget do not break.

## Design

Same three screens and the same flows. Only the look changes: warm off-white and near-black,
pine green as the one accent (red only for problems), Literata for headings, Hanken Grotesk
for text, Spline Sans Mono for IDs. Ruled tables in place of cards, and corners of 3 px.

## Steps

Each step ends with real test output, known bugs, the key code explained, and 3 interview questions.

1. **Reliability.** Job types in engine rules and fake service. A crash test that must fail
   when "ask before paying again" is off. Random kills, both sanitizers. Docker Compose runs.
2. **Basic use.** Businesses with members. A test that tries every request with another
   business's login and key. Search, timeline, the new look on Home and Jobs. Browser tests.
3. **Integration.** `/v1/jobs`, webhooks, Connect, C++ example, one-page quick start.
4. **Polish and deploy.** Chart, dark mode, keyboard check, CI scans. HTTPS through Caddy,
   strong secrets required at start, backup and a restore that is really tried, deploy guide.

## Limits that stay

- One engine on one server. If the server is down, new requests wait until it is back.
- "Only once" needs a payment service that recognises a repeated key or can be asked. For a
  service with neither, a crash at the wrong moment ends in *Needs attention*, not a guess.
