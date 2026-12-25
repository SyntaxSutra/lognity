"""Kills the real engine at random moments while it refunds through the adapter.
Usage: python3 crash_check.py path/to/lognity-engine [seconds]"""
import collections
import http.client
import json
import os
import random
import subprocess
import sys
import tempfile
import threading
import time

from adapter import Razorpay, make_server
from fake_razorpay import Fake, serve

ENGINE, SECONDS = os.path.abspath(sys.argv[1]), float(sys.argv[2]) if len(sys.argv) > 2 else 30
PORT = int(os.environ.get("CHECK_PORT", 7311))
FAULTS = ["lose_before", "lose_after", "500_after", "409", "429", "forget", None, None, None, None]
random.seed(PORT)

sys.stdout, out = open(os.devnull, "w"), sys.stdout  # the adapter's own lines
fake = Fake()
adapter = make_server(Razorpay("rzp_test_fake", "x", f"http://127.0.0.1:{serve(fake).server_port}"), port=0)
threading.Thread(target=adapter.serve_forever, daemon=True).start()
folder = tempfile.mkdtemp(prefix="lognity-razorpay-")
env = {**os.environ, "LOGNITY_DATA_DIR": folder, "LOGNITY_PORT": str(PORT), "PROVIDER_PORT": str(adapter.server_port),
       "PROVIDER_TIMEOUT_MS": "30000", "LOGNITY_BACKOFF_BASE_MS": "20", "LOGNITY_BACKOFF_CAP_MS": "200",
       "LOGNITY_MAX_FAILURES": "1000", "LOGNITY_DEMO": "0"}


def start():
    return subprocess.Popen([ENGINE], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def ask(method, path, body=None, key=None):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=3)
    try:
        c.request(method, path, body and json.dumps(body), {"Idempotency-Key": key} if key else {})
        res = c.getresponse()
        return res.status, json.loads(res.read())
    except (OSError, ValueError, http.client.HTTPException):
        return 0, {}
    finally:
        c.close()


accepted, stop = {}, time.monotonic() + SECONDS


def shop(n):
    i = 0
    while time.monotonic() < stop:
        i += 1
        key, payment = f"p1:shop{n}-{i:06d}", f"pay_{n:02d}{i:010d}"
        fake.add(payment)
        body = {"order_id": f"O-{n}-{i}", "amount_cents": 5000, "currency": "INR", "payment_reference": payment}
        while True:  # the same key until there is an answer
            status, job = ask("POST", "/jobs", body, key)
            if status in (200, 201, 202):
                accepted[key] = job["id"]
                break
            time.sleep(0.02)
        time.sleep(0.1)


engine, kills = start(), 0
shops = [threading.Thread(target=shop, args=(n,)) for n in range(6)]
for t in shops:
    t.start()
while time.monotonic() < stop:
    with fake.lock:
        fake.faults = random.choices(FAULTS, k=20)
    time.sleep(random.uniform(0.02, 0.3))
    engine.kill()
    engine.wait()
    kills += 1
    engine = start()
for t in shops:
    t.join()
fake.faults = []
deadline, states = time.monotonic() + 30, {}
while time.monotonic() < deadline:
    jobs = [ask("GET", f"/jobs/{id}")[1] for id in accepted.values()]
    states = collections.Counter(j.get("state") for j in jobs)
    if set(states) == {"DONE"}:
        break
    time.sleep(2)
engine.kill()

count = collections.Counter(r["notes"]["lognity_key"] for r in fake.refunds)
twice = [k for k, n in count.items() if n > 1]
lost = [k for k in accepted if not count[k]]
print(f"kills {kills}\naccepted {len(accepted)}\nrefunds at the fake Razorpay {len(fake.refunds)}\n"
      f"refunded twice {len(twice)}\nnever refunded {len(lost)}\nstates {dict(states)}", file=out)
print("unfinished because:", collections.Counter(j.get("last_error") for j in jobs if j.get("state") != "DONE").most_common(4), file=out)
ok = kills > 0 and accepted and not twice and not lost and set(states) == {"DONE"}
print("PASS" if ok else f"FAIL {twice[:3]} {lost[:3]} {folder}", file=out, flush=True)
os._exit(0 if ok else 1)
