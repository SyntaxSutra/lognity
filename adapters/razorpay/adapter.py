"""Connects Lognity's engine to Razorpay, in test mode only.

It speaks the protocol from docs/guides/connect.md on one side and Razorpay's refund
API on the other. Python's standard library is all it needs.

Settings, from the environment or from the file named in RAZORPAY_SETTINGS:
  RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET   test keys, rzp_test_...
  HOST, PORT                             127.0.0.1 and 7002
  RAZORPAY_URL                           only for tests, and only on this computer
"""
import base64
import contextlib
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REAL_URL = "https://api.razorpay.com"
PAYMENT_ID = re.compile(r"pay_[A-Za-z0-9]{6,40}")
TIMEOUT_S = 8  # per call. The engine waits 30 s for all of them together.


class Unclear(Exception):
    """No usable answer."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None  # a redirect could carry the secret to another host


class Razorpay:
    def __init__(self, key_id, secret, url=REAL_URL):
        if not key_id.startswith("rzp_test_"):
            raise ValueError("RAZORPAY_KEY_ID must be a test key (rzp_test_...). This adapter refuses live keys.")
        if not secret:
            raise ValueError("RAZORPAY_KEY_SECRET is empty")
        if url != REAL_URL and urllib.parse.urlsplit(url).hostname != "127.0.0.1":
            raise ValueError("RAZORPAY_URL may only point to 127.0.0.1")
        self.url = url
        self.auth = "Basic " + base64.b64encode(f"{key_id}:{secret}".encode()).decode()
        self.open = urllib.request.build_opener(NoRedirect).open

    def call(self, method, path, body=None, headers=None):
        """Returns (status, answer). Raises Unclear if there is no readable answer."""
        request = urllib.request.Request(
            self.url + path, method=method, data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": self.auth, "Content-Type": "application/json", **(headers or {})})
        try:
            try:
                with self.open(request, timeout=TIMEOUT_S) as res:
                    status, raw = res.status, res.read()
            except urllib.error.HTTPError as err:
                with err:
                    status, raw = err.code, err.read()
            answer = json.loads(raw)
        except (OSError, ValueError, urllib.request.http.client.HTTPException) as err:
            raise Unclear(f"no usable answer from Razorpay ({type(err).__name__})") from None
        if not isinstance(answer, dict):
            raise Unclear("Razorpay sent something unexpected")
        return status, answer

    def refunds_of(self, payment):
        found = []
        while True:
            status, page = self.call("GET", f"/v1/payments/{payment}/refunds?count=100&skip={len(found)}")
            if status != 200 or not isinstance(page.get("items"), list):
                raise Unclear("could not read the payment's refunds: " + reason(status, page))
            found += page["items"]
            if len(page["items"]) < 100:
                return found

    def find(self, payment, key):
        """The refund that was made for this key, if any. The key is in its notes."""
        for refund in self.refunds_of(payment):
            if note(refund, "lognity_key") == key and refund.get("status") != "failed":
                return refund
        return None


def note(refund, name):
    notes = refund.get("notes")  # Razorpay sends [] when there are none
    return notes.get(name) if isinstance(notes, dict) else None


def reason(status, answer):
    error = answer.get("error")
    text = error.get("description") if isinstance(error, dict) else None
    return f"Razorpay: {text or f'HTTP {status}'}"


def refused(why):
    return 422, {"error": why}


def not_paid(why):
    """Surely nothing was paid, and trying again can help."""
    return 503, {"error": why}


def unclear(why):
    """The engine will look before it does anything else."""
    return 502, {"error": why}


def paid(refund):
    return 200, {"payment_id": refund["id"]}


class OneAtATime:
    """A lock per refund.

    When the engine is killed, its last call may still be on its way to
    Razorpay. The restarted engine asks about the same refund, and must not hear
    "not found" until that call has ended.
    """

    def __init__(self):
        self.guard, self.locks = threading.Lock(), {}

    @contextlib.contextmanager
    def __call__(self, key):
        with self.guard:
            entry = self.locks.setdefault(key, [threading.Lock(), 0])
            entry[1] += 1
        try:
            with entry[0]:
                yield
        finally:
            with self.guard:
                entry[1] -= 1
                if entry[1] == 0:
                    del self.locks[key]


def pay(razorpay, key, job, refund):
    payment = refund.get("payment_reference") or ""
    if not PAYMENT_ID.fullmatch(payment):
        return refused("Razorpay needs the original payment's ID (pay_...) as payment_reference")

    # Look first. Razorpay does not say how long it remembers an idempotency
    # key, and a person may press Retry weeks later.
    try:
        status, original = razorpay.call("GET", f"/v1/payments/{payment}")
        if status in (400, 404):
            return refused(reason(status, original))
        if status != 200:
            return not_paid(reason(status, original))
        earlier = razorpay.find(payment, key)
    except Unclear as err:
        return not_paid(str(err))
    if earlier:
        return paid(earlier)
    # Razorpay takes no currency and would use the payment's own.
    if original.get("currency") != refund["currency"]:
        return refused(f"the payment was made in {original.get('currency')}, not {refund['currency']}")

    # The same job always gives the same body, as Razorpay demands for a repeated key.
    body = {"amount": refund["amount_cents"], "speed": "normal",
            "notes": {"lognity_key": key, "lognity_job": job, "order": refund["order_id"]}}
    repeat_key = "lgn_" + hashlib.sha256(f"{key}\n{payment}".encode()).hexdigest()
    try:
        status, answer = razorpay.call("POST", f"/v1/payments/{payment}/refund", body,
                                       {"X-Refund-Idempotency": repeat_key})
        if status == 200:
            if answer.get("status") == "failed":
                return refused("Razorpay could not make this refund (status failed)")
            if not str(answer.get("id", "")).startswith("rfnd_"):
                return unclear("Razorpay's answer has no refund ID")
            return paid(answer)
        why = reason(status, answer)
        if status in (401, 403, 429):
            return not_paid(why)
        if status == 409 or status >= 500 or "in progress" in why:
            return unclear(why)
        # "Already refunded" may mean: by us, a moment ago.
        earlier = razorpay.find(payment, key)
        return paid(earlier) if earlier else refused(why)
    except Unclear as err:
        return unclear(str(err))


def lookup(razorpay, key, payment):
    if not PAYMENT_ID.fullmatch(payment):
        return 404, {"status": "NOT_FOUND"}  # pay() never sends these to Razorpay
    try:
        refund = razorpay.find(payment, key)
    except Unclear as err:
        return unclear(str(err))
    return paid(refund) if refund else (404, {"status": "NOT_FOUND"})


def ledger(razorpay, q, limit):
    """Refunds that Lognity made, among the newest 100 of the whole account."""
    status, page = razorpay.call("GET", "/v1/refunds?count=100")
    if status != 200:
        raise Unclear(reason(status, page))
    rows = [{"payment_id": r["id"], "key": note(r, "lognity_key"), "job_id": note(r, "lognity_job"),
             "amount_cents": r["amount"], "currency": r["currency"], "status": r["status"],
             "reference": r["payment_id"], "at": r["created_at"] * 1000, "calls": None}
            for r in page["items"] if note(r, "lognity_key")]
    if q:
        rows = [r for r in rows if q in r["key"] or q in (r["payment_id"], r["job_id"], r["reference"])]
    return {"payments": rows[:limit], "total": len(rows), "repeated_calls": 0,
            "complete": len(page["items"]) < 100}


class Health:
    """The dashboard asks every 2 seconds. Razorpay is asked once a minute."""

    def __init__(self, razorpay):
        self.razorpay, self.lock = razorpay, threading.Lock()
        self.until, self.answer = 0, None

    def get(self):
        with self.lock:
            if time.monotonic() > self.until:
                try:
                    status, page = self.razorpay.call("GET", "/v1/refunds?count=1")
                    error = None if status == 200 else reason(status, page)
                except Unclear as err:
                    error = str(err)
                self.answer = {"kind": "razorpay", "mode": "test", "available": error is None, "error": error}
                self.until = time.monotonic() + (10 if error else 60)
            return self.answer


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        # A killed engine drops its connections. That is expected.
        if not isinstance(sys.exception(), ConnectionError):
            super().handle_error(request, client_address)


def make_server(razorpay, host="127.0.0.1", port=7002):
    health, only = Health(razorpay), OneAtATime()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = 60

        def log_message(self, *_):
            pass

        def answer(self, status, body):
            raw = json.dumps(body).encode()
            try:
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            except OSError:  # the engine is gone. It looks the refund up when it is back.
                self.close_connection = True

        def do_POST(self):
            size = int(self.headers.get("Content-Length") or 0)
            if self.path != "/payments" or size > 65536:
                self.close_connection = True
                return self.answer(404, {"error": "not found"})
            raw = self.rfile.read(size)
            key, job = self.headers.get("Idempotency-Key"), self.headers.get("X-Job-Id")
            try:
                refund = json.loads(raw)
                # An order or a message must never turn into a refund.
                if refund.get("type", "refund") != "refund":
                    return self.answer(*refused("this adapter only does refunds"))
                if not key or not job or type(refund["amount_cents"]) is not int or refund["amount_cents"] < 1:
                    raise ValueError
                refund["currency"], refund["order_id"]
            except (ValueError, KeyError, TypeError, AttributeError):
                return self.answer(400, {"error": "not a valid refund"})
            try:
                with only(key):
                    status, body = pay(razorpay, key, job, refund)
            except Exception as err:  # a bug here must never look like "not paid"
                status, body = unclear(f"adapter error ({type(err).__name__})")
            print(f"{job} {status} {body.get('payment_id') or body.get('error')}", flush=True)
            self.answer(status, body)

        def do_GET(self):
            url = urllib.parse.urlsplit(self.path)
            query = dict(urllib.parse.parse_qsl(url.query))
            try:
                if url.path == "/payments/lookup" and self.headers.get("Idempotency-Key"):
                    key = self.headers["Idempotency-Key"]
                    with only(key):
                        result = lookup(razorpay, key, self.headers.get("X-Payment-Reference") or "")
                    return self.answer(*result)
                if url.path == "/ledger":
                    return self.answer(200, ledger(razorpay, query.get("q", ""), int(query.get("limit", 100))))
                if url.path == "/behaviour":
                    return self.answer(200, health.get())
                if url.path == "/healthz":
                    return self.answer(200, {"ok": True})
            except Exception as err:
                return self.answer(502, {"error": str(err) if isinstance(err, Unclear) else "adapter error"})
            self.answer(404, {"error": "not found"})

    return Server((host, port), Handler)


def settings():
    values = dict(os.environ)
    if path := values.get("RAZORPAY_SETTINGS"):
        with open(path, encoding="utf-8-sig") as f:
            for line in f:
                name, sep, value = line.strip().partition("=")
                if sep and not name.startswith("#"):
                    values[name.strip()] = value.strip().strip("\"'")
    return values


if __name__ == "__main__":
    s = settings()
    try:
        client = Razorpay(s.get("RAZORPAY_KEY_ID", ""), s.get("RAZORPAY_KEY_SECRET", ""), s.get("RAZORPAY_URL") or REAL_URL)
    except ValueError as err:
        sys.exit(str(err))
    server = make_server(client, s.get("HOST", "127.0.0.1"), int(s.get("PORT", "7002")))
    print("Razorpay adapter (test mode) is ready", flush=True)
    server.serve_forever()
