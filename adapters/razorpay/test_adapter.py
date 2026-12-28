import contextlib
import http.client
import io
import json
import threading
import time
import unittest

from adapter import Razorpay, make_server
from fake_razorpay import Fake, serve

P = "pay_29QQoUBi66xm2f"


class AdapterTest(unittest.TestCase):
    def setUp(self):
        self.fake = Fake()
        self.fake.add(P)
        razorpay = serve(self.fake)
        client = Razorpay("rzp_test_fake", "not-a-secret", f"http://127.0.0.1:{razorpay.server_port}")
        self.adapter = make_server(client, port=0)
        threading.Thread(target=self.adapter.serve_forever, args=(0.02,), daemon=True).start()
        quiet = contextlib.redirect_stdout(io.StringIO())
        quiet.__enter__()
        self.addCleanup(quiet.__exit__, None, None, None)
        for server in (razorpay, self.adapter):
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)

    def ask(self, method, path, headers=None, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.adapter.server_port, timeout=10)
        c.request(method, path, None if body is None else json.dumps(body), headers or {})
        res = c.getresponse()
        out = res.status, json.loads(res.read())
        c.close()
        return out

    def pay(self, key="p1:return-1", job="job-1", **changes):
        refund = {"order_id": "ORD-1", "amount_cents": 5000, "currency": "INR", "payment_reference": P, **changes}
        return self.ask("POST", "/payments", {"Idempotency-Key": key, "X-Job-Id": job}, refund)

    def look(self, key="p1:return-1", payment=P):
        return self.ask("GET", "/payments/lookup", {"Idempotency-Key": key, "X-Payment-Reference": payment})

    def test_pays_and_finds_it_again(self):
        self.assertEqual(self.look(), (404, {"status": "NOT_FOUND"}))
        status, answer = self.pay()
        self.assertEqual((status, answer["payment_id"]), (200, self.fake.refunds[0]["id"]))
        self.assertEqual(self.look(), (200, answer))
        self.assertEqual(self.fake.refunds[0]["notes"]["order"], "ORD-1")

    def test_same_key_pays_once_even_if_razorpay_forgot_the_key(self):
        first = self.pay()
        self.fake.keys.clear()
        self.assertEqual(self.pay(), first)
        self.assertEqual(len(self.fake.refunds), 1)

    def test_already_refunded_by_us_counts_as_paid(self):
        first = self.pay(amount_cents=100_000)
        self.fake.keys.clear()
        self.fake.lists_stale = 1  # the first look misses it
        self.assertEqual(self.pay(amount_cents=100_000), first)

    def test_twenty_at_once_pay_once(self):
        answers = []
        threads = [threading.Thread(target=lambda: answers.append(self.pay())) for _ in range(20)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertEqual({a[0] for a in answers}, {200})
        self.assertEqual(len(self.fake.refunds), 1)

    def test_a_lookup_waits_for_a_call_that_is_on_its_way(self):
        self.fake.slow = 0.4
        t = threading.Thread(target=self.pay)
        t.start()
        time.sleep(0.15)
        self.assertEqual(self.look()[0], 200)
        t.join()

    def test_other_keys_are_other_refunds(self):
        self.pay()
        self.pay(key="p1:return-2", job="job-2")
        self.assertEqual(len(self.fake.refunds), 2)

    def test_unclear_answers_are_never_called_unpaid(self):
        for i, fault in enumerate(["lose_after", "500_after", "lose_before", "409"]):
            with self.subTest(fault):
                self.fake.faults = [fault]
                key = f"p1:unclear-{i}"
                self.assertEqual(self.pay(key=key)[0], 502)
                self.assertEqual(self.look(key)[0], 200 if "after" in fault else 404)
                self.assertEqual(self.pay(key=key)[0], 200)
                self.assertEqual(sum(r["notes"]["lognity_key"] == key for r in self.fake.refunds), 1)

    def test_sure_failures_can_be_tried_again(self):
        self.fake.faults = ["429", "401"]
        self.assertEqual([self.pay()[0] for _ in range(3)], [503, 503, 200])

    def test_no_refund_is_sent_when_the_check_before_it_fails(self):
        self.fake.lists_fail = 1
        self.assertEqual(self.pay()[0], 503)
        self.assertEqual(self.fake.posts, 0)

    def test_lookup_that_fails_is_not_a_no(self):
        self.fake.lists_fail = 1
        self.assertEqual(self.look()[0], 502)

    def test_refuses_a_different_currency(self):
        status, answer = self.pay(currency="USD")
        self.assertEqual((status, self.fake.posts), (422, 0))
        self.assertIn("INR", answer["error"])

    def test_only_refunds_become_refunds(self):
        for kind in ("payment", "order", "message", None, 7):
            self.assertEqual(self.pay(type=kind)[0], 422, kind)
        self.assertEqual(self.fake.posts, 0)
        self.assertEqual(self.pay(type="refund")[0], 200)

    def test_refuses_bad_payments(self):
        self.fake.add("pay_onlyAuthorized", status="authorized")
        for reference in ("", "../../v1/orders", "pay_unknown999", "pay_onlyAuthorized"):
            self.assertEqual(self.pay(payment_reference=reference)[0], 422, reference)
        self.assertEqual(self.pay(amount_cents=100_001)[0], 422)
        self.assertEqual(self.fake.refunds, [])

    def test_a_failed_refund_is_not_paid(self):
        self.fake.next_status = "failed"
        self.assertEqual(self.pay()[0], 422)
        self.assertEqual(self.look()[0], 404)

    def test_finds_a_refund_behind_a_hundred_others(self):
        self.pay(amount_cents=1)
        for i in range(120):
            self.fake.refund(P, {"amount": 1}, f"other-refund-{i}")
        self.assertEqual(self.look()[0], 200)

    def test_ledger_shows_only_lognitys_refunds(self):
        self.pay()
        self.fake.refund(P, {"amount": 1}, "by-somebody-else")
        _, answer = self.ask("GET", "/ledger?q=return-1&limit=100")
        self.assertEqual([p["job_id"] for p in answer["payments"]], ["job-1"])
        self.assertEqual(self.ask("GET", "/ledger?q=nothing")[1]["total"], 0)
        self.assertTrue(answer["complete"])
        for i in range(100):
            self.fake.refund(P, {"amount": 1}, f"more-{i}")
        self.assertFalse(self.ask("GET", "/ledger")[1]["complete"])  # older ones may be hidden
        self.assertTrue(self.ask("GET", "/behaviour")[1]["available"])

    def test_only_test_keys_and_only_razorpay(self):
        for args in (("rzp_live_x", "s"), ("", "s"), ("rzp_test_x", ""), ("rzp_test_x", "s", "https://evil.example")):
            with self.assertRaises(ValueError):
                Razorpay(*args)


if __name__ == "__main__":
    unittest.main()
