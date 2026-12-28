# Lognity

[![Tests](https://github.com/SyntaxSutra/lognity/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SyntaxSutra/lognity/actions/workflows/ci.yml)

**Kill the server in the middle of a refund. It still pays once.**

[![One refund goes to two servers, and both are killed right after the bank paid. The ordinary code pays a second time. Lognity reads its log, asks the bank, and pays nothing twice.](docs/crash.gif)](https://lognity.vercel.app/app)

[**Watch it, 90 seconds**](https://lognity.vercel.app/app) ·
[**Kill the server yourself**](https://lognity.vercel.app) ·
[Start it](#quick-start) ·
[Add it to your app](docs/quickstart.md) ·
[How it works](#how-it-works)

Lognity runs refunds, payments, orders and messages for other apps, and does each one once,
even if somebody clicks twice, a reply gets lost or a server dies half-way.

- **An engine in C++17** writes every step to disk before it acts on it, and finds out after a
  crash what really happened.
- **An API and a dashboard** (Node, TypeScript, PostgreSQL, React) show the story of every job.
- **Other apps connect** with an API key, a widget and signed webhooks.
- **Test mode only.** No real money moves, and no card details are stored.

![Home: the server was killed, one refund was paid once, and below it how many jobs are done, waiting or need attention](docs/overview.jpg)

## Does it work?

The same test, with its protection switched on and off. It kills the engine with `SIGKILL`
at random moments while jobs keep coming in.

| | Kills | Jobs accepted | Done twice | Lost |
|---|---|---|---|---|
| **Lognity** | 10,000 | 22,845 | **0** | **0** |
| Provider ignores repeated keys, Lognity still asks first | 4,000 | 10,957 | **0** | **0** |
| **Protection removed**: ignores keys, does not ask | 200 | 543 | **75** | 0 |

The last row matters most: it shows that the test can fail. In the first row, 1,583 jobs were
interrupted half-way. [How this was measured](docs/benchmarks.md), and what a `SIGKILL`
does not prove: [Limits](#limits).

**See it yourself:** the red button on Home sends one refund to Lognity and to a small program
that just tries again, kills both right after the bank paid, and reads the bank's own record. The
*Crash Laboratory* stops the engine at one of nine exact moments.

![Crash Laboratory: nine moments to choose from, and every step until the refund was paid exactly once](docs/lab.jpg)

## Quick start

**1. Start it.** You need [Docker](https://docs.docker.com/get-started/get-docker/). In this folder:

```bash
docker compose up
```

The first start builds everything and takes a few minutes. Without Docker, see
[below](#without-docker).

**2. Open <http://localhost:8080>** and name your business and make an account. Sample
refunds are there already, and test mode is on: only play money moves.

**3. On Home, press *Kill the server*.** One request, one refund. Next, open the *Crash
Laboratory* and choose the exact moment.

**4. On Connect, make a key.** It is put into an example for PowerShell, curl, C++, Node
and Python. In Node it is this:

```js
await lognity.create({ key: "return-8812", type: "refund", order_id: "ORD-1042", amount_minor: 129900, currency: "INR" });
```

The checklist on Home ticks itself when a step works.

| Screen | What it is for |
|---|---|
| **Home** | How many jobs are done, waiting or need attention. The demo. |
| **Jobs** | Search by order, payment, status or date, see what happened to it, retry it safely |
| **Connect** | A key, an example, and messages to your app (webhooks) |

Everything else is in the menu at the top right. One server can hold several businesses:
click the name next to the logo. Each has its own people, keys and refunds.

### If something does not work

| You see | Do this |
|---|---|
| A red dot at the top | Click it. It names the part that is not running. |
| Port 8080 is in use | Start with another one: `PORT=8081 docker compose up` |
| *Webhook address unreachable* | Check the URL and that your app is running, then press *Send a test* |
| A job *needs attention* | Open it. It says why it failed and what to do next. |

Watching new people try it: [usability-test.md](docs/usability-test.md).

## Add it to your app

[**quickstart.md**](docs/quickstart.md) is one page, with curl and C++.
[connect.md](docs/connect.md) has the rest, and [examples/shop](examples/shop) is a small
shop that uses all of it.

![The refund widget on the example shop](docs/widget.jpg)

## How it works

```mermaid
flowchart LR
  web[React dashboard] --> api[Node API]
  api -->|jobs, actions| engine[C++ engine]
  engine -->|1. write, fsync| log[(Log on disk)]
  engine -->|2. pay, look up| provider[Provider simulator]
  engine -->|3. write the result| log
  api -->|copies events| pg[(PostgreSQL)]
  app[Your app] -->|API key| api
  api -->|webhooks| app
```

- The engine writes every step to its log **before** acting on it. After a crash it
  reads the log again.
- If it cannot know whether a payment happened, it **asks the provider** first.
- Every try carries the **same idempotency key**, and the provider pays a key once.
- PostgreSQL holds a copy for searching. It can be rebuilt from the log.

This is "effectively once": a request may be sent twice, but the money moves once. It
depends on the provider honouring its keys.

| Read | To learn |
|---|---|
| [architecture.md](docs/architecture.md) | The parts, and the path of one refund |
| [design.md](docs/design.md) | The log format, the job states, and why |
| [failure-model.md](docs/failure-model.md) | What is covered and what is not |
| [recovery.md](docs/recovery.md) | What happens after a crash, and when a person must act |
| [security.md](docs/security.md) | Roles, logins, demo mode |
| [sign-in.md](docs/sign-in.md) | Creating accounts, Google and GitHub |
| [deploy.md](docs/deploy.md) | A server with HTTPS, backups, updates |
| [connect.md](docs/connect.md) | Keys, SDKs, webhooks, widget, real payments |
| [api.md](docs/api.md) | Every request |
| [benchmarks.md](docs/benchmarks.md) | Measurements |

| Folder | Contents |
|---|---|
| `engine/` | Log, job states, retries, worker pool, HTTP (C++17) |
| `provider/` | Simulated payment company with its own ledger |
| `api/` | Businesses, logins, roles, audit log, crash lab, copy to PostgreSQL (Express, TypeScript) |
| `web/` | Public site, dashboard, widget, SDKs (React, Tailwind) |
| `adapters/razorpay/` | Sends refunds to a Razorpay test account |
| `examples/cpp/` | One refund from C++, sent twice on purpose |
| `examples/shop/` | A shop that sends its refunds through Lognity |
| `tools/` | Server setup, backup and restore, crash test, load test, log viewer, end-to-end checks |

## Tests

```bash
sudo apt install g++ cmake ninja-build libgtest-dev
cmake -G Ninja -B build && cmake --build build
ctest --test-dir build --output-on-failure
```

Add `-DSANITIZE=address` or `-DSANITIZE=thread` to the first `cmake` for the sanitizers.

```bash
./build/fault_test                            # one crash at each exact point
./build/crash_test --kills 10000 --cells 12   # crashes at random points
./build/load_test --rate 1000 --seconds 12
node tools/smoke.mjs                          # needs the stack running
node tools/restore_check.mjs                  # the same, and it rolls the data back
```

The API tests need an empty PostgreSQL database in `TEST_DATABASE_URL`, then
`npm ci && npm test` in `api/`. Node 24.7 or newer is needed.

The browser tests need a running stack in demo mode **that is not yours**, because they add
accounts and kill the engine. In `web/`: `npm ci`, then
`LOGNITY_URL=http://localhost:8080 npm run e2e`. They use the Edge on your computer, or
Chrome with `CHANNEL=chrome`.

## Without Docker

Build as above, start PostgreSQL, then use one terminal for each:

```bash
bash tools/run_local.sh build data
cd api && npm ci && LOGNITY_DEMO=1 npm run dev
cd web && npm ci && npm run dev               # http://localhost:5173
```

## Limits

- One engine and one disk. There is no failover.
- Real power cuts were not tested, only imitated.
- Finished jobs are never deleted, because that record stops a second payment. Memory and disk grow with them.
- The provider is a simulation. There is an adapter for Razorpay's test mode, which has not
  been run against the real Razorpay yet. No real money moves.
- Logging in with Google and GitHub was tested with a stand-in, not with the real ones.
- Emails are optional and were tested with a stand-in, not with a real mail service. The email of a password account is not checked.
- Nobody outside the project has reviewed the security.
- Demo mode is on by default and lets every operator crash the engine. Read
  [deploy.md](docs/deploy.md) before putting this on the internet.
