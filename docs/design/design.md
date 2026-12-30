# Design

How Lognity pays each refund once, even if the engine is killed at any moment.
[failure-model.md](failure-model.md) lists what is covered and what is not.

## The promise

A payment is a call to somebody else's computer. If the reply never arrives,
nobody can tell "it was not paid" from "it was paid and the reply was lost".
No log on our side can fix that. So the promise is built from two halves:

1. **At least once (engine).** Every accepted job is on disk, and is worked on
   until there is a clear answer.
2. **At most once (provider).** Every try carries the same idempotency key, and
   the provider pays a key only once.

Together they give an effect that happens once, often called *effectively once*.

**The exception is DEAD.** After 10 failed attempts, about 1 to 2 minutes, the engine gives up and a person
decides. If money may have moved, the job says so (`maybe_paid`), and a manual retry
asks the provider before it pays.

**Four types, one path.** A job is a `refund`, `payment`, `order` or `message`. The engine
treats them alike, and only refunds and payments need an amount
([job_type.h](../../engine/src/job_type.h)). A job without a type is a refund, so older logs
still load. The rule is checked where requests come in, never during replay: a job that was
accepted stays accepted.

## The log

Each record is a 24-byte header, then type, job id and JSON data. Numbers are
little-endian.

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | Magic bytes `F7 4F 4F 57` |
| 4 | 1 | Format version, now 3 |
| 5 | 1 | Length of type |
| 6 | 2 | Length of job id |
| 8 | 4 | Length of data |
| 12 | 8 | Sequence number |
| 20 | 4 | CRC-32C of everything except these 4 bytes |
| 24 | | Type, job id, data. Data is 8 bytes `synced` and then JSON |

`synced` is the newest record that was surely on disk when this one was written. Version 2 did not
have it. Its logs still load, but an engine from before this change refuses a log that a newer one
has written to, so going back to an older version needs the backup from before the update.

The lengths let a reader see that a record is incomplete before it looks at the
content. The version lets an old program refuse a newer file instead of calling it
damaged. `./build/wal_dump <file>` prints a log file as text.

| Situation at startup | What happens |
|---|---|
| Damaged record that was never synced | It was being written during the crash. Cut it off, with everything after it. |
| Damaged record, and a later one says it had been synced | A crash cannot cause this. Refuse to start. |
| Sequence number missing | Refuse to start. |
| Written by a newer version, or in the old text format | Refuse to start. |
| Damage in an older segment | Refuse to start. Older segments were fully synced. |

Details that are easy to get wrong:

- **`write` is not enough.** It copies data into the kernel's memory. That
  survives a killed process but not a power cut. `fsync` forces it to disk.
- **New files need the folder synced too**, or the file name can vanish.
- **Replayed records are synced again** before the engine acts on them. After a
  `kill -9` they may exist only in the kernel's memory.
- **A failed `fsync` is final.** Linux may throw the unsaved data away and
  report success next time. The engine exits and rebuilds from the log.
- **Nothing is shown before it is durable.** `GET /jobs/{id}`, repeated
  `POST`s and `GET /events` all wait for, or leave out, records still in memory.
  Otherwise PostgreSQL could copy an event that a crash then erases.

## Job states

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> RUNNING
  RUNNING --> DONE: paid
  RUNNING --> RETRY_WAIT: not paid
  RUNNING --> UNKNOWN: no clear answer, or crash
  UNKNOWN --> RECONCILING: ask the provider
  RECONCILING --> DONE: it was paid
  RECONCILING --> RETRY_WAIT: no payment found
  RECONCILING --> UNKNOWN: still no clear answer
  RETRY_WAIT --> RUNNING
  RUNNING --> DEAD: attempts used up
  RECONCILING --> DEAD: attempts used up
  DEAD --> PENDING: manual retry
  DEAD --> UNKNOWN: manual retry, maybe paid
  PENDING --> CANCELLED
  RETRY_WAIT --> CANCELLED
```

Every change is on disk before the engine acts on it. The same `apply()` function
handles live changes and replay, so a restart cannot follow different rules.

- **UNKNOWN never gives up.** It keeps asking, because both guesses could be wrong.
- **What counts as a failure.** Each failed attempt counts once. Lookups and engine
  crashes do not count, because they say nothing about the refund.
- **Cancel** works only while no attempt may have paid.
- **Pausing and settings** are records in the log too, so they survive a restart.

## How a provider answer is treated

| Answer | Meaning | Next |
|---|---|---|
| 200, 201 with a payment id | Paid | DONE |
| Could not connect | Never sent | Retry |
| 503, 429 | Provider promises nothing was paid | Retry |
| Timeout, dropped connection, other 5xx | Unknown | UNKNOWN: look the key up before anything else |
| Other 4xx | Refused for good | DEAD at once |

Waits double from 0.5 s up to 30 s, with random jitter. The chosen time is
logged, so a restart keeps it.

## Threads

- HTTP threads accept jobs. One dispatcher moves due jobs from a min-heap to the
  worker pool. One thread writes snapshots.
- Lock order is always snapshot lock, store lock, log lock.
- No lock is held during `fsync` or a provider call, except while a snapshot
  starts a new log segment.

**Group commit.** Threads add records to a queue. The first to need durability
becomes the leader: it writes the whole queue and calls `fsync` once. Threads
that arrive meanwhile form the next batch. No thread is told "done" before the
`fsync` that covers its record, so it is as safe as one `fsync` each.

## Snapshots

Every 10,000 records the engine saves all jobs: write a temporary file, `fsync`,
`rename`, `fsync` the folder. The log starts a new segment at the same moment, so
startup reads the snapshot and only the newest segments.

Old segments are **kept**. They allow the PostgreSQL copy to be rebuilt in full,
and a damaged snapshot costs time and not data.

## PostgreSQL is a copy

The API copies events with their sequence number as primary key. An event and its
effect on the job row commit together, so stopping or repeating at any point is
safe. If the engine's log is replaced (a new `log_id`), the copy is thrown away
and rebuilt.

## Limits

- **One engine only.** A file lock stops a second one from using the same log.
  Two engines would need an agreed leader, for example through Raft.
- **One disk.** If it is lost, so are the jobs.
- **Real power cuts were not tested.** See [failure-model.md](failure-model.md).
- **The last record.** If the disk damages exactly the newest record later, it
  looks like a torn write and is dropped.
- **Disk and memory only grow.** Segments, finished jobs and their keys are never
  deleted. A real system would expire keys and archive segments.
- **A snapshot pauses the store** while it copies the job table in memory.
- **The provider is fake.** Real ones keep keys for a limited time (often a day
  or so), so retries must end before that.
- **The engine and provider have no login.** They must stay on a private network.
