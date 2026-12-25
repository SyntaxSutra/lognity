"""An imitation of Razorpay's refund API, written from its documentation.
It can misbehave on purpose. It is not proof of how the real one behaves."""
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Fake:
    def __init__(self):
        self.lock = threading.Lock()
        self.payments, self.refunds, self.keys = {}, [], {}
        self.faults = []  # used one per refund call: lose_before, lose_after, 500_after, 409, 429, 401, forget
        self.next_status, self.slow = "processed", 0
        self.posts = self.lists_fail = self.lists_stale = 0

    def add(self, payment, amount=100_000, currency="INR", status="captured"):
        self.payments[payment] = {"id": payment, "amount": amount, "currency": currency, "status": status}

    def of(self, payment):
        return [r for r in reversed(self.refunds) if r["payment_id"] == payment]

    def refund(self, payment, body, key):
        bad = lambda text, status=400: (status, {"error": {"code": "BAD_REQUEST_ERROR", "description": text}})
        if key in self.keys:
            old_body, answer = self.keys[key]
            return (200, answer) if old_body == (payment, body) else bad("Different request with the same idempotency key has already been processed.")
        p = self.payments.get(payment)
        if not p:
            return bad("The id provided does not exist")
        if p["status"] != "captured":
            return bad("The payment status should be captured for action to be taken.")
        done = sum(r["amount"] for r in self.of(payment) if r["status"] != "failed")
        if done >= p["amount"]:
            return bad("The payment has been fully refunded already.")
        if done + body["amount"] > p["amount"]:
            return bad("The refund amount provided is greater than amount captured.")
        r = {"id": f"rfnd_{len(self.refunds) + 1:014d}", "entity": "refund", "amount": body["amount"],
             "currency": p["currency"], "payment_id": payment, "notes": body.get("notes") or [],
             "created_at": int(time.time()), "status": self.next_status}
        self.refunds.append(r)
        self.keys[key] = ((payment, body), r)
        return 200, r


def serve(fake, port=0):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *_):
            pass

        def answer(self, status, body):
            raw = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def hang_up(self):
            self.close_connection = True

        def do_GET(self):
            path, _, query = self.path.partition("?")
            q = dict(p.split("=") for p in query.split("&") if p)
            count, skip = int(q.get("count", 10)), int(q.get("skip", 0))
            with fake.lock:
                if path == "/v1/refunds":
                    return self.answer(200, {"items": fake.refunds[::-1][skip:skip + count]})
                if m := re.fullmatch(r"/v1/payments/(\w+)/refunds", path):
                    if fake.lists_fail:
                        fake.lists_fail -= 1
                        return self.answer(500, {"error": {"description": "server error"}})
                    if fake.lists_stale:
                        fake.lists_stale -= 1
                        return self.answer(200, {"items": []})
                    return self.answer(200, {"items": fake.of(m[1])[skip:skip + count]})
                p = fake.payments.get(path.rsplit("/", 1)[1])
            self.answer(*((200, p) if p else (400, {"error": {"description": "The id provided does not exist"}})))

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            payment, key = self.path.split("/")[3], self.headers["X-Refund-Idempotency"]
            time.sleep(fake.slow)
            assert re.fullmatch(r"[A-Za-z0-9_-]{10,}", key)
            with fake.lock:
                fake.posts += 1
                fault = fake.faults.pop(0) if fake.faults else None
                if fault == "lose_before":
                    return self.hang_up()
                if fault in ("409", "429", "401"):
                    return self.answer(int(fault), {"error": {"description": "fault " + fault}})
                if fault == "forget":
                    fake.keys.clear()
                answer = fake.refund(payment, body, key)
            if fault == "lose_after":
                return self.hang_up()
            if fault == "500_after":
                return self.answer(500, {"error": {"description": "server error"}})
            self.answer(*answer)

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True).start()
    return server
