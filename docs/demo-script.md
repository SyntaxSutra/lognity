# 90-second demo

Record the browser at 1280 × 800. Have Home, the Crash Laboratory and the README open.
Do one full practice run first: the engine needs about 3 seconds to come back.

| Time | Show | Say |
|---|---|---|
| 0–8 s | Crash Laboratory, **After the payment** is chosen | "This engine pays refunds. I will kill it at the worst moment: the money has moved, but nobody has written that down." |
| 8–25 s | **Run experiment** | "The process really dies here. It starts again, reads its log, and finds one payment it is not sure about." |
| 25–38 s | **Paid exactly once** | "It asks the provider first instead of paying again. This is the provider's own record: one payment." |
| 38–48 s | *Same key twice*, **Send 10 at the same time** | "Ten equal requests at once. One refund, one payment." |
| 48–65 s | README, the table *Does it work?* | "I killed it 10,000 times at random. 22,845 jobs, none done twice, none lost. Then I removed the protection, and the same test paid 75 of 543 jobs twice. So the test can fail." |
| 65–80 s | Connect, the example with a key | "Another app connects with one request and a key from its own database." |
| 80–90 s | README, *Limits* | "It is one engine on one disk, in test mode, and real power cuts were only imitated." |

## One line for a CV

> Built Lognity, a C++17 job engine with a write-ahead log and idempotency keys; 10,000 forced
> crashes produced 0 duplicate and 0 lost jobs out of 22,845.

Every number is in [benchmarks.md](benchmarks.md) with its command. Say "against a simulated
provider, on one laptop" when somebody asks. Do not claim real users or real payments.

`video/lognity-short.mp4` (71 seconds) and `video/lognity-long.mp4` (3.5 minutes) are films with a
computer voice and subtitles. `video/lognity-how-to-use-90s.mp4` is silent and only shows how to
use it. They are not in Git, so upload one somewhere and link it. For a job application, record the 90 seconds above in
your own voice.

Still to do by a person: record that, and watch somebody from outside connect their own
app with [quickstart.md](quickstart.md). [usability-test.md](usability-test.md) has the form.
