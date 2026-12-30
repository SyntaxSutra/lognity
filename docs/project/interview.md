# Interview notes

Write your own answer first, then compare. The file names show where to look.

**Why log before acting?**
If we pay first and crash before writing it down, nothing remembers the payment.
With `RUNNING` on disk first, a restart knows the job may have been paid and asks
the provider. (`Engine::run_job`)

**What if the crash happens after payment but before DONE is saved?**
The job is `RUNNING` in the log. Recovery logs `RECOVERED`, and the job becomes
`UNKNOWN`. The engine looks the key up at the provider, finds the payment, and
writes `DONE`. (`CrashWhileRunningAsksTheProviderFirst`)

**If you can look payments up, why do you still need idempotency keys?**
A lookup can say "not found" while the first request is still on its way. Paying
again without a key could then pay twice. The lookup saves needless calls and gives
a clear history. The key gives the safety. (`SlowFirstCallThatPaysAfterTheRetryIsSafe`)

**What if the provider ignores idempotency keys?**
Then exactly-once is impossible for us. Some jobs would be paid twice, or we would
have to stop retrying and leave some unpaid. The best fallback is to look the
payment up before each retry, which still leaves a small gap.
(`WithoutIdempotencyALostReplyDoesPayTwice`)

**Why is fsync slow, and how does group commit help?**
It waits for the disk itself to confirm. Its cost hardly depends on how much is
written, so one `fsync` for many waiting records costs about the same as for one.
(`Wal::sync`, numbers in `benchmarks.md`)

**What happens if the disk fills up?**
`write` fails, perhaps part-way. The log closes, the engine exits, and nobody was
told their job was accepted. The next start cuts off the partial record. It cannot
do useful work until there is space. (`FullDiskClosesTheLogAndKeepsEarlierRecords`)

**How would you run two engines at once?**
This version cannot; a file lock prevents it. Two engines would each run a job
unless they agreed on an owner. Either split jobs by key between separate logs, or
copy one log to several machines with an elected leader (Raft).

**Why not use Temporal or a queue library?**
At work I would. They are tested far beyond this. I built it to learn what they do
inside. A queue alone would not be enough either: it delivers at least once, so the
idempotency key is still needed.

## Harder follow-ups

- Why does a repeated `POST` wait for `fsync` when it writes nothing?
- Why must a failed `fsync` not be retried?
- Why may a torn record appear only at the end of the newest segment?
- Why does `kill -9` prove less than pulling the power cable?
- Why is this "effectively once" and not "exactly once"?
- Why is the retry time logged and not calculated again after a restart?
- Why is a job that ran out of attempts sometimes marked `maybe_paid`?
- Why does an `UNKNOWN` job never give up, while a refused one does?
- Why does a log record carry a version number?
- What does the dashboard show if PostgreSQL is emptied?
- Closed loop against open loop: why can the first hide bad latency?
