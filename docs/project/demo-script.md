# 90-second demo

Record the browser at 1280 × 800. Have the front page, the dashboard and the README open.
Do one full practice run first.

| Time | Show | Say |
|---|---|---|
| 0–8 s | Front page, press **Kill the server** | "One refund goes to two servers. I kill both right after the bank has paid, before either could note that." |
| 8–22 s | *1 request, 2 refunds* beside *1 request, 1 refund* | "The ordinary code tries again and pays twice. Lognity reads its log, asks the bank first, and pays once. These are the bank's own payment numbers." |
| 22–38 s | The switch **Protection**, off and then on | "The same test, 200 random kills each. Without the protection 75 of 543 jobs were done twice. With it, none. So the test can fail." |
| 38–55 s | *Crash Laboratory*, **Power cut**, **Run experiment** | "I can choose the exact moment. Here half of the last bytes are gone, and the log notices the torn record." |
| 55–65 s | *Same key twice*, **Send 10 at the same time** | "Ten equal requests at once. One refund, one payment." |
| 65–80 s | Connect, the example with a key | "Another app connects with one request and a key of its own." |
| 80–90 s | README, *Limits* | "It is one engine on one disk, in test mode, and real power cuts were only imitated." |

## One line for a CV

> Built Lognity, a C++17 job engine with a write-ahead log and idempotency keys; 10,000 forced
> crashes produced 0 duplicate and 0 lost jobs out of 22,845.

Every number is in [benchmarks.md](../design/benchmarks.md) with its command. Say "against a simulated
provider, on one laptop" when somebody asks. Do not claim real users or real payments.

The film on the website and at the top of the README (`web/showcase/how-to.mp4`) is silent and
shows the same path. For a job application, record the 90 seconds above in your own voice.

Still to do by a person: record that, and watch somebody from outside connect their own
app with [quickstart.md](../guides/quickstart.md). [usability-test.md](usability-test.md) has the form.
