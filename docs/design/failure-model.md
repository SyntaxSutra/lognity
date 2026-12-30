# Failure model

What can go wrong, what Lognity does about it, and what it does not cover.

## The promise and its assumptions

People call this "exactly once". More precisely it is **effectively once**: a payment
request may be sent more than once, but its effect happens once. This holds if:

1. The provider pays a given key at most once and remembers keys for longer than we
   retry.
2. The disk keeps what `fsync` said it saved.
3. Only one engine uses a log. A file lock enforces this on one machine.

The first one can be replaced. If the provider ignores repeated keys but can say what it
did, asking first is enough, with two conditions: `LOGNITY_SETTLE_MS` is longer than a call
of a dead engine can still be on its way, and `PROVIDER_TIMEOUT_MS` is longer than the
provider ever needs. A call that lands after both is done twice. If the provider can do
neither, jobs are done twice after a crash. The [crash test](benchmarks.md#crash-test)
shows each case.

## Covered

Each row is a repeatable test in `engine/tools/fault_test.cpp`, and an experiment in the
Crash Laboratory. The names are the values of the `X-Fault` header.

| Failure | Name | What the next start finds | Result |
|---|---|---|---|
| Dies before the write | `before_write` | Nothing. The client had no answer. | The client's repeat creates it |
| Dies after the write, before `fsync` | `after_write` | Usually the record | The repeat finds it |
| Power cut before `fsync` | `power_cut` | Half a record | Cut off, the repeat creates it |
| Disk full | `disk_full` | Half a record | Cut off, the repeat creates it |
| Dies before the payment call | `after_fsync` | `RUNNING`, outcome unknown | Asks, finds nothing, pays |
| Dies after the payment | `after_payment` | `RUNNING`, outcome unknown | Asks, finds it, does not pay |
| Dies before saving the result | `before_done` | `RUNNING`, outcome unknown | Asks, finds it, does not pay |

Failures of the provider:

| Failure | Next step |
|---|---|
| Refuses, or cannot be reached | Try again later |
| Answer too late, or lost | State `UNKNOWN`: ask before paying again |
| Cannot even say whether it paid | Keep asking. Never guess. |

A lookup that finds nothing is not proof: a slow payment request may still arrive
later. The next try is safe anyway, because it carries the same key.

## Not covered

| Failure | Why |
|---|---|
| The disk is lost | There is one copy of the log |
| The machine is down for long | There is no second engine to take over |
| A disk that lies about `fsync` | Software cannot detect it |
| Real power cuts | Never tested on a real machine. `power_cut` and [thousands of simulated ones](benchmarks.md#simulated-power-cuts) imitate them |
| The provider forgets keys | Real ones often keep them for about a day |
| Damage to exactly the newest record, later on | It looks the same as a torn write and is dropped |
| A person paying by hand while the engine retries | It is outside the system |
