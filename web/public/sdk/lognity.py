"""Lognity for Python 3.9 or newer. One file, no dependencies. Server side only."""
import hashlib
import hmac
import json
import random
import re
import time
import urllib.error
import urllib.parse
import urllib.request


class LognityError(Exception):
    def __init__(self, status, code, message, next=None):
        super().__init__(f"{message}. {next}" if next else message)
        self.status, self.code = status, code  # status 0 = no answer


class Lognity:
    def __init__(self, api_key, base_url, tries=6, timeout=10):
        self._key, self._base = api_key, base_url.rstrip("/") + "/v1"
        self._tries, self._timeout = tries, timeout

    def create(self, key, type, **job):
        """`type` is refund, payment, order or message. `key` names the job: use one from
        your own database, and the same one when you try again."""
        return self._call("POST", "/jobs", {"type": type, **job}, {"Idempotency-Key": key})

    def refund(self, key, **job):
        return self.create(key, "refund", **job)

    def get(self, job_id):
        """The job and its timeline."""
        return self._call("GET", "/jobs/" + urllib.parse.quote(job_id, safe=""))

    def list(self, **filters):
        """type, order_id, status, to, limit, before. For `from`, use list(**{"from": ...})."""
        return self._call("GET", "/jobs?" + urllib.parse.urlencode(filters))

    def cancel(self, job_id):
        return self._call("POST", f"/jobs/{urllib.parse.quote(job_id, safe='')}/cancel", {})

    def retry(self, job_id):
        """Only after needs_attention. It stays the same job."""
        return self._call("POST", f"/jobs/{urllib.parse.quote(job_id, safe='')}/retry", {})

    def create_link(self, **link):
        """Store the link you get: calling this twice makes two."""
        return self._call("POST", "/refund_links", link, tries=1)

    def me(self):
        return self._call("GET", "/me")

    def _call(self, method, path, body=None, headers=None, tries=None):
        data = None if body is None else json.dumps(body).encode()
        attempt = 0
        while True:
            attempt += 1
            request = urllib.request.Request(self._base + path, data, method=method, headers={
                "Authorization": "Bearer " + self._key, "Content-Type": "application/json", **(headers or {})})
            try:
                with urllib.request.urlopen(request, timeout=self._timeout) as answer:
                    return json.load(answer)
            except urllib.error.HTTPError as e:
                try:
                    answer = json.load(e)
                except ValueError:
                    answer = {}
                failure = LognityError(e.code, answer.get("code", "error"), answer.get("error", f"HTTP {e.code}"), answer.get("next"))
                if e.code not in (429, 502, 503, 504):
                    raise failure from None
            except (OSError, ValueError):
                failure = LognityError(0, "no_answer", "Lognity did not answer")
            if attempt >= (tries or self._tries):
                raise failure
            time.sleep(min(8, 0.25 * 2 ** attempt) * random.uniform(0.5, 1))


def read_webhook(raw_body, signature_header, secret, tolerance_seconds=300):
    """Checks a webhook and returns it. `raw_body` is the bytes exactly as they arrived."""
    found = re.fullmatch(r"t=(\d+),v1=([0-9a-f]{64})", signature_header or "")
    if not found:
        raise LognityError(400, "bad_signature", "missing or malformed signature")
    expected = hmac.new(secret.encode(), found[1].encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, found[2]):
        raise LognityError(400, "bad_signature", "wrong signature")
    if abs(time.time() - int(found[1])) > tolerance_seconds:
        raise LognityError(400, "too_old", "this message is too old")
    return json.loads(raw_body)
