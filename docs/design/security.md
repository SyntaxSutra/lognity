# Security

## Businesses are separate

One server can hold many businesses. Each has its own people, refunds, keys, webhooks,
limits and audit log. Someone can work for several, with a different role in each.

- Every request acts for exactly one business. The server takes it from the list of members
  or from the API key, never from an ID in the address or the body.
- A business you do not belong to and one that does not exist get the same answer.
- `api/test/walls.test.ts` sends every request there is with the login and the key of
  another business. It takes the list from the running program, so a new request that
  nobody thought about makes the test fail.
- To check the test itself, 50 of these conditions were taken out of the code, one at a
  time. The test noticed all 50 on 25 December 2026.

**What still shows through:** refund numbers count up over the whole server, so a business
can guess how much all of them send together. The Payment records page looks through the newest
5,000 payments of the whole server, so a busy neighbour can push older ones out of it. The page warns about a missing payment only
where its list still reaches. All
businesses share one engine: in demo mode, a crash started in one is felt by all.

## Who may do what

Roles count within one business.

| | Viewer | Operator | Admin |
|---|---|---|---|
| See refunds, payments, events | yes | yes | yes |
| Send, retry, cancel | | yes | yes |
| Crash lab (demo mode only) | | yes | yes |
| People, keys, webhooks, limits, audit log | | | yes |

The first account is the **owner of the server**. Only the owner can add a business, pause, change engine settings, rebuild the
copy, change the simulator and see the engine's metrics. The owner cannot look into a
business without being invited to it.

After that, joining a business needs an invitation from an admin, which works once and for three
days. Whether strangers may create an account with a business of their own is a setting, and it is
off on a server. So is logging in with Google or GitHub: [sign-in.md](../guides/sign-in.md). Admins can also change roles and remove people. They can make a link for a new
password only for somebody who works nowhere else, because it opens the whole account.
Nobody can do these things to their own account, so one admin always remains.

An owner who forgot the password gets a link from a command on the server itself
([how](../guides/deploy.md#when-something-is-wrong)). It works once and for one hour, ends all other sessions,
and leaves a line in the audit log. No page or API does this. Whoever can run commands on the
server can also read its database, so the command gives them nothing new.

| | API key | Refund link |
|---|---|---|
| Send refunds | yes, unless the key is read-only | one, with a fixed order and amount |
| See refunds | only those of its business | only that one |
| Dashboard | no | no |

## How it is protected

- **Passwords** are stored as Argon2id hashes (19 MiB, 2 passes). They need 10 characters, and
  the ones that guessers try first, such as `Password123`, are refused. Changing one ends all
  other sessions.
- **Sessions** are random 7-day tokens in a cookie that scripts cannot read and other
  sites cannot use. The database stores only a hash of each token, and logging out
  deletes it at once. JWTs would stay valid until they expire.
- **A second step at login** is there for everybody who turns it on. The password, Google and
  GitHub all stop before it, and so does a password link that was asked for by email. Each code
  works once. The app's key is derived from `LOGNITY_SECRET`, so a stolen database cannot make
  codes, and recovery codes are stored as hashes. Ten wrong codes in 15 minutes, from all
  addresses together, stop codes for the account until the time is over. Somebody who has your
  password can use that to keep you out, but gets no further.
- **Emails** say the same to a stranger whether an account exists or not. They hold no text that
  a stranger can choose, except a business name made of plain letters. At most 5 an hour to one
  person and 200 a day. The password never goes over a line without TLS.
- **API keys, invitations and refund links** are random 256-bit values. Only hashes are
  stored, so a stolen database does not contain them.
- **Webhook secrets** are derived from `LOGNITY_SECRET` and are not in the database.
- **Webhooks cannot reach inside.** The address must be https and public. The name is
  resolved once, every address is checked, and the connection goes to exactly that one, so a
  name that changes its address between check and use gains nothing. A test plays that trick.
  Redirects are not followed.
- **Money limits.** A daily limit per business and the order total are checked under a
  database lock before the engine hears of a refund, so parallel requests cannot pass.
- **The widget** can be framed only by sites that the business listed.
- **The audit log** records changes by people. A database trigger refuses to change or
  delete its rows. One change is allowed: when an account is deleted, "deleted account 12"
  takes the place of its email.
- **Deleting an account** is a command on the server
  ([how](../guides/deploy.md#when-something-is-wrong)). It ends the logins and closes a business that
  nobody else works in, with its keys, webhooks and links. The jobs stay.
- **A business that a stranger opened** has limits of its own on jobs, links and everything else
  it can set up: [sign-in.md](../guides/sign-in.md#who-can-create-an-account).
- **Limits:** 30 login attempts in 15 minutes per address, 20 wrong ones per account,
  600 requests a minute per API key, 3,000 per address, 20 live connections per person, and
  16 KB per request. A browser that logged in before is counted on its own, so strangers who
  guess cannot lock it out. A browser that is new to the account can be locked out for 15 minutes.
- **Other sites** cannot call the dashboard's API: no CORS headers, a strict cookie, a
  check of `Sec-Fetch-Site`, and a content security policy.
- **Personal data.** The log is never deleted, so jobs should carry order numbers and no
  names. A field that is not on the list, such as a card number, is refused.
- **Input** is checked against a strict schema, and SQL always uses parameters.
- **The health check is open.** `GET /api/health` needs no login, because nobody can log in
  while the database is down. It says only which part answers, without addresses or errors.

## Attack it yourself

`tests/attack.mjs` attacks a running Lognity over the network: made-up logins, rights that a
viewer does not have, database commands in every search field, broken requests, files outside
the website, requests from other sites, webhooks into the private network, and guessing.
`web/e2e/attack.spec.ts` puts scripts into names and notes and checks that none runs. All 27
checks and the browser test passed on 25 December 2026. Use a test copy: it locks an account.

```sh
LOGNITY_EMAIL=... LOGNITY_PASSWORD=... node tests/attack.mjs http://localhost:8080
```

These are the attacks we thought of. Nobody from outside has examined Lognity yet.

## The public demo

`/api/try` lets a stranger kill a server. What keeps that harmless:

- It is another engine, with its own log and its own simulator. The API refuses to start if its
  address is the one of the real engine.
- A visitor chooses nothing. The amount, the order and the moment are fixed, and what they send
  is not read.
- One run at a time, 12 per address in ten minutes, 3,000 a day for everybody.
- The answer holds steps, times and payment numbers. No keys, no texts from inside.
- Any website may call it, so it reads no cookie. All other addresses stay closed to other sites.
- The unprotected program in the comparison is fixed code. It gets no input from a visitor and
  none of the server's secrets.

## Demo mode

`/debug/crash` and the `X-Fault` header work only when the *engine* was started with
`LOGNITY_DEMO=1`. Otherwise the first answers 404 and the second is ignored, even for
an admin. The API also refuses its own demo routes. In demo mode every operator can
crash the engine on purpose, so do not use it for anything else.

## On the internet

[deploy.md](../guides/deploy.md) is the way to do it. `tools/setup.sh` and `docker-compose.https.yml`
take care of these:

- Everything goes over HTTPS, and only Caddy's ports are open. **The engine, the provider and
  PostgreSQL stay on a private network.** They have no login of their own.
- The API refuses to start with an `https` address when `LOGNITY_SECRET` or
  `LOGNITY_SETUP_CODE` is missing, short or not random, when the database password is short,
  or when webhooks may reach private addresses.
- The first account owns the server. A new certificate is listed publicly within seconds, so
  strangers can find the address before you. That account therefore needs the setup code.
- `TRUST_PROXY=1` lets the limits on guessing see the visitor's real address. Faking an
  `X-Forwarded-For` header does not get around them.

## Scans

GitHub runs these on every change and every Monday. They were also run by hand on
25 December 2026 and found nothing open. The official images of PostgreSQL and Caddy are not
part of it: trivy lists serious holes in both that only their makers can fix, so
[update every month](../guides/deploy.md#update).

| What | With |
|---|---|
| Secrets in the files, and on GitHub in the whole history | gitleaks, with rules for Lognity's own keys |
| Known holes in the packages | `npm audit` |
| Mistakes in C++ | cppcheck. The address and thread sanitizers run with the tests. |
| Mistakes in shell scripts | shellcheck |
| Known holes in Lognity's Docker images | trivy |

## Not included

Checking that an email address is real, copying backups to another place by itself, failover, and
encryption of the log by Lognity. Azure encrypts its disks. A backup copied elsewhere is not encrypted. The log holds order numbers, amounts and
reasons, but no card or bank details. Somebody who knows an email address can block
logins to that account for 15 minutes by guessing wrongly 20 times.
