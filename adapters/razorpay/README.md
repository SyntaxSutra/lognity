# Razorpay, test mode

Sends Lognity's refunds to your Razorpay **test** account. Test mode moves no real money,
and the adapter refuses live keys.

## Try it on this computer

1. Log in to the [Razorpay dashboard](https://dashboard.razorpay.com) and switch to **test
   mode**. Under *Account & Settings*, *Websites & API keys*, press *Generate Key*. The secret is shown once.
2. Close the window in which Lognity runs. In the `local` folder run:

       powershell -ExecutionPolicy Bypass -File start.ps1 -Razorpay

   The first time it opens `razorpay.env`. Paste the key ID and the secret, save, and run
   the command again. The file stays on this computer and Git ignores it.
3. Open <http://localhost:8080> and create an account. It is separate from the demo's.
4. You need a payment to pay back. In Razorpay's test mode, make a payment link and pay it
   with one of their [test cards or test UPI IDs](https://razorpay.com/docs/payments/payments/test-card-details/).
   Copy the payment ID (`pay_...`) from *Transactions*. Its status must be *Captured*.
5. In Lognity choose **New refund**, paste the ID, and send. The refund must appear in
   Razorpay's dashboard with the same `rfnd_...` ID.

Other platforms send the ID as `payment_reference`.

## How it avoids paying twice

- Before each refund it reads the payment's refunds and looks for Lognity's key in their
  notes. If it is there, nothing is sent.
- It sends `X-Refund-Idempotency`, always the same for the same refund.
- After a timeout, a 5xx or a 409 it says "unclear", so the engine looks before it repeats.
- One call at a time per refund, so a restarted engine cannot overtake its own last call.

It also refuses a refund in another currency than the payment, because Razorpay would
silently use the payment's own.

## What was checked

    python3 test_adapter.py                          # 16 tests
    python3 crash_check.py path/to/lognity-engine    # kills the engine at random

On 25 December 2026, three crash checks with 504 kills in total: 4,388 refunds accepted,
0 made twice, 0 lost. **All of this ran against `fake_razorpay.py`,** an imitation written
from [Razorpay's documentation](https://razorpay.com/docs/api/refunds/create-normal), and not
against Razorpay itself.

## Limits

- "Paid" means that Razorpay accepted the refund. By their documentation the customer gets
  the money in 5 to 7 working days. If a refund fails later, the Payments page shows it, but
  its status in Lognity stays "paid" and no webhook is sent.
- The Payments page shows Lognity's refunds among the newest 100 of the Razorpay account.
- Every platform that you connect can refund any payment of the account, if it knows the ID.
  Give each a daily limit.
- Refunds that somebody makes in Razorpay's dashboard are not in Lognity.
- Run one adapter only. The one-at-a-time rule works inside one process.
