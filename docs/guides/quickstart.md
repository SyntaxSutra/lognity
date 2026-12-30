# Quick start

Your app sends a job. Lognity does it **once**, also when somebody clicks twice, a reply
gets lost or a server stops. Test mode only: no real money moves.

**1. Start it and get a key.** Run `docker compose up` ([or without Docker](../../local/README.md)),
open <http://localhost:8080>, make an account, and press **Connect**, *Make my key*.

**2. Send a job with curl** (Linux, macOS, Git Bash; *Connect* also has PowerShell):

```bash
export LOGNITY_KEY=lgn_...
curl http://localhost:8080/v1/jobs \
  -H "Authorization: Bearer $LOGNITY_KEY" \
  -H "Idempotency-Key: refund-ORD-1042" \
  -H "Content-Type: application/json" \
  -d '{"type":"refund","order_id":"ORD-1042","amount_minor":49900,"currency":"INR"}'
```

Send it twice: you get the same `id`. The key names the job, so take it from your database.

**3. Or with C++.** Put [lognity.hpp](../../web/public/sdk/lognity.hpp) next to this `refund.cpp`:

```cpp
#include <cstdlib>
#include <iostream>
#include "lognity.hpp"

int main() try {
  lognity::Client client("http://localhost:8080", std::getenv("LOGNITY_KEY"));
  lognity::NewJob refund;
  refund.type = "refund";
  refund.order_id = "ORD-1042";
  refund.amount_minor = 49900;  // 499.00
  lognity::Job job = client.create("refund-ORD-1042", refund);
  std::cout << job.id << " " << client.wait(job.id).status << "\n";
} catch (const std::exception& e) {
  std::cerr << e.what() << "\n";
  return 1;
}
```

```bash
g++ -std=c++11 refund.cpp -o refund -lwininet   # Windows. On Linux and macOS: -lcurl
./refund                                        # job-17 done
```

**4. Know the words.**

| `type` | Needs |
|---|---|
| `refund`, `payment` | `order_id`, `amount_minor`, `currency` |
| `order`, `message` | `order_id`; for a message also `note`, its text |

| `status` | Meaning |
|---|---|
| `waiting`, `processing` | Lognity is on it |
| `done` | It happened, once |
| `needs_attention` | Lognity stopped trying. Look at it, then `POST /v1/jobs/{id}/retry` |
| `cancelled` | Stopped before it started, with `POST /v1/jobs/{id}/cancel` |

`GET /v1/jobs/{id}` shows a job with its timeline, `GET /v1/jobs?order_id=ORD-1042` searches.
An error has a `code`, an `error` to read, and `next`: what to do.

**5. Get told.** Add your address on *Connect*. You get `job.created`, `job.done`,
`job.needs_attention` and `job.cancelled`, signed. [How to check them](connect.md#webhooks).
