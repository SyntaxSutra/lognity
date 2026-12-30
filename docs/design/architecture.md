# Architecture

```mermaid
flowchart LR
  web[React dashboard] -->|HTTP, live events| api[Node API]
  api -->|jobs, actions| engine[C++ engine]
  api -->|reads the ledger| provider[Provider simulator]
  engine -->|1. write, fsync| log[(Log on disk)]
  engine -->|2. pay, look up| provider
  api -->|copies events| pg[(PostgreSQL)]
```

| Part | Owns | Can be lost? |
|---|---|---|
| Engine | The log: every refund and what happened to it | **No.** Back up its data folder. |
| Provider | Its own ledger of payments | It stands for another company |
| API | Nothing. Checks logins and roles, passes requests on | Yes |
| PostgreSQL | Accounts and the audit log, and a **copy** of the events | The copy yes, accounts no |

The engine knows nothing about Node or PostgreSQL. It accepts, pays and recovers
refunds without them.

## One refund, step by step

1. The browser makes a key and sends the refund. If no answer arrives, it sends the
   same request with the same key.
2. The API checks the login, role and data, and adds the user to the key.
3. The engine writes `CREATED`, waits for `fsync`, and only then answers.
4. A worker writes `RUNNING`, waits for `fsync`, and only then calls the provider.
5. The answer is written as `DONE`, `RETRY_WAIT` or `UNKNOWN`.
6. The API copies new events to PostgreSQL and tells the browsers that something
   changed. They load what they show again.

## Live updates

The browser holds one Server-Sent Events connection. A message says only "something
changed" and carries no data. So a lost message costs nothing, and access rules live
in one place, the normal requests.

## Two independent records

The Payment records page shows the *provider's* ledger and compares each payment with the
engine's log. If the engine had a bug and paid twice, this page would show it. The
engine's own records might not. It also warns about the other direction: a job that the log
calls done and the provider does not list.
