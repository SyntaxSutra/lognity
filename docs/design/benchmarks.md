# Benchmarks

Measured on 25 December 2026. All programs ran on one machine:

- AMD Ryzen 7 5800HS (8 cores, 16 threads), 16 GB RAM, laptop SSD
- Ubuntu 26.04 inside WSL2 on Windows 11, Linux 6.18, data on ext4
- GCC 15.2, CMake `RelWithDebInfo`

**These numbers move a lot on this laptop.** It ran on battery, and WSL2 keeps its disk
in a file on Windows. Speed here depends mostly on how fast `fsync` is, and that changed
between runs. Measure again on your own server before quoting them for it.

## Crash test

    ./build/crash_test --kills 10000 --cells 12

| | |
|---|---|
| `SIGKILL`s delivered | 10,000 |
| Jobs accepted | 22,845 (5,800 refunds, 5,787 payments, 5,649 orders, 5,609 messages) |
| **Jobs done more than once** | **0** |
| Jobs accepted but not done | 0 |
| Jobs interrupted before their result was saved | 1,583 |
| Found by asking the provider, not sent again | 2,407 |
| Time | 71 s |

Twelve engine and provider pairs ran side by side. Each engine lived 2 to 150 ms.
The provider also refused 5% of calls and lost 5% of replies. The failure limit was
raised, so that no job gave up. This was seed 277816795. Counts change a little between
runs, because thread timing differs.

**Does the test notice a broken system?** Two things protect a job: the provider does a
repeated key only once, and the engine asks before it tries again. Each run has 200 kills.

| Provider knows repeated keys | Engine asks first | Jobs | Done more than once | Result |
|---|---|---|---|---|
| yes | yes | 548 | 0 | PASS |
| no | yes | 533 | 0 | PASS |
| no | **no** | 543 | **75** | **FAIL** |
| no | yes, but the provider cannot say | 540 | **75** | **FAIL** |

No run lost a job. The second row was repeated with 4,000 kills: 10,957 jobs, 0 done more than once. The third
row uses `lognity-engine-unsafe`, which is built for this test only. All four run in `ctest`.

    ./build/crash_test --kills 200 --cells 3 --lookup-only --settle-ms 150 --engine ./build/lognity-engine-unsafe

`SIGKILL` is not a power cut. See [failure-model.md](failure-model.md).

Random kills rarely hit one exact moment, so `./build/fault_test` stops the engine once
at each of 7 chosen points. Each refund there was paid once too.

## Simulated power cuts

    ./build/sim_test --seed 200001 --seeds 5000

Measured on 30 December 2026. `sim_test` runs the engine's own code with a simulated disk, clock,
provider and thread order. One seed decides everything, so a failure can be repeated exactly:
`./build/sim_test --seed 22 --trace` prints every step.

| | |
|---|---|
| Seeds | 5,000 |
| Power cuts | 19,339 |
| Killed processes | 12,848 |
| Log ends repaired at a restart | 2,780 |
| Jobs accepted | 321,760 |
| **Accepted jobs lost, changed or paid twice** | **0** |
| Time | 111 s, while another run used the same machine |

A power cut keeps what was fsynced. Of the rest it keeps any part, and may leave zeros or
nonsense in it. After every crash the test compares the engine with what clients were told
and with what the provider paid.

**It found two real bugs.** In both, no job was lost, but the engine refused to start after a power
cut and a person would have had to repair the log. Both are fixed, and `wal_test.cpp` tests them.

1. The first write to a new log file was damaged at its start. The engine said "this is not a log
   file" (seeds 22 and 534 of the first run).
2. One write held several records. The disk kept a later one and damaged an earlier one, which
   looked like damage to saved data. This took 3,500 more seeds to find: 7 of them hit it. Each
   record now says what was already saved when it was written, see [design.md](design.md#the-log).

**Does it notice a broken engine?** Each of these switches one protection off. `ctest` runs all
three and fails if the test does not notice.

| Switched off | What the test reports |
|---|---|
| `fsync` of the log | an accepted job is gone |
| `fsync` of the folder | an accepted job is gone |
| Asking the provider before trying again | paid twice |

**What it does not cover:** the HTTP server, real disks that lie about `fsync`, damage to data
that was already saved, and two threads touching the same memory at the same instant, because
only one thread runs at a time here. ThreadSanitizer looks for the last one.

## Group commit

    ./build/load_test --seconds 5 --no-group-commit
    ./build/load_test --seconds 5

32 clients, each sending its next job as soon as the last was accepted. One run each,
directly after each other, in a slow period of the disk.

| | Accepted per second | Accept p50 | Accept p99 | Records per fsync |
|---|---|---|---|---|
| One fsync per record | 120 | 271 ms | 298 ms | 1.0 |
| Group commit | 1,325 | 24.5 ms | 33.7 ms | 19.1 |

This is the rate of *accepting*. Jobs arrived faster than they were paid: with group
commit the engine completed 521 jobs per second while the queue grew. The same test in
a fast period accepted 2,735 and completed 1,125 per second.

## Sustained load

    ./build/load_test --seconds 12 --rate 1000

1,000 refunds per second for 12 s, each paid through the provider over HTTP. Latency
counts from when a job was due to be sent. End to end is from the `CREATED` record to
the `DONE` record. "Raw fsync" was measured just before each run.

| Run | Raw fsync, median | Completed per second | Accept p99 | End to end p50 | End to end p99 |
|---|---|---|---|---|---|
| 1 | 6.4 ms | 997 | 29 ms | 46 ms | 794 ms |
| 2 | 3.1 ms | 997 | 23 ms | 27 ms | 51 ms |
| 3 | 3.3 ms | 998 | 24 ms | 26 ms | 49 ms |

Three runs a few minutes earlier **did not keep up**. The disk was slower, and the engine
completed 526 to 550 per second, so refunds waited 5 s in the middle and up to 11 s. None
was lost or paid twice. So 1,000 per second is close to the limit on this machine and not
a safe promise.

The provider added no delay of its own, which a real one would.
