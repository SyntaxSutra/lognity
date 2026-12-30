// End-to-end check of a running stack in demo mode, through the public API only.
// Usage: node tests/smoke.mjs [http://localhost:8080]
// Makes the first account. If there is one already, set LOGNITY_EMAIL and
// LOGNITY_PASSWORD to the account of the server's owner.
import { createServer } from "node:http";
import { Lognity, readWebhook } from "../web/public/sdk/lognity.mjs";

const base = process.argv[2] ?? "http://localhost:8080";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = "";
let business; // the ID of the one we act for, once there are several

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      cookie,
      ...(business && { "lognity-business": String(business) }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
function check(ok, what) {
  console.log(ok ? "ok  " : "FAIL", what);
  if (!ok) process.exit(1);
}
async function until(what, test, seconds = 40) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) {
    const value = await test().catch(() => null);
    if (value) return (check(true, what), value);
  }
  check(false, `${what} (waited ${seconds} s)`);
}
const refund = (key, simulate) =>
  call(
    "POST",
    "/jobs",
    {
      type: "refund",
      order_id: "SMOKE-1",
      amount_cents: 500,
      currency: "INR",
      ...(simulate && { simulate }),
    },
    { "idempotency-key": key },
  );
const status = async () => (await call("GET", "/status")).body;
const finished = (id) => async () => {
  const { body } = await call("GET", `/jobs/${id}`);
  return ["DONE", "DEAD"].includes(body.job?.state) && body;
};
const payments = async (key) => (await call("GET", `/ledger?q=${key}`)).body.payments;

await until("the API answers", async () => (await fetch(`${base}/api/healthz`)).ok);
const run = Math.random().toString(36).slice(2, 10).padEnd(8, "0");
const { LOGNITY_EMAIL, LOGNITY_PASSWORD } = process.env;
const entered = LOGNITY_EMAIL
  ? await call("POST", "/auth/login", { email: LOGNITY_EMAIL, password: LOGNITY_PASSWORD })
  : await call("POST", "/auth/register", { email: `smoke-${run}@example.com`, password: `pw-${run}-${run}` });
check(entered.status < 300, `logged in ${entered.body.error ?? ""}`);
business = (await call("GET", "/me")).body.business?.id;
await until("the engine is up", async () => (await status()).engine.up);

const lost = await refund(`${run}-lost`, "lose_reply");
check(lost.status === 201, "accepted a refund whose reply will be lost");
check((await refund(`${run}-lost`, "lose_reply")).body.id === lost.body.id, "same key gives the same job");
const story = await until("it finished", finished(lost.body.id));
check(story.job.state === "DONE" && story.job.attempts === 1, "the payment was found, not sent again");
check((await payments(`${run}-lost`)).length === 1, "the provider's ledger shows one payment");

const many = await Promise.all(Array.from({ length: 10 }, () => refund(`${run}-many`)));
check(many.filter((r) => r.status === 201).length === 1, "ten requests at once created one refund");
check(new Set(many.map((r) => r.body.id)).size === 1, "and all ten got the same job");
const other = await call(
  "POST",
  "/jobs",
  { type: "refund", order_id: "SMOKE-1", amount_cents: 501, currency: "INR" },
  { "idempotency-key": `${run}-many` },
);
check(other.status === 409, "the same key with another amount is refused");

const dead = await refund(`${run}-dead`, "always_fail");
const gaveUp = await until("a hopeless refund gave up", finished(dead.body.id));
check(gaveUp.job.state === "DEAD", "it is in the dead letter queue");
check((await call("POST", `/jobs/${dead.body.id}/retry`)).status === 200, "it can be retried by hand");
check(
  (await call("POST", `/jobs/${story.job.id}/cancel`)).status === 409,
  "a paid refund cannot be cancelled",
);

await sleep(5500); // the engine refuses to be killed right after a start
const slow = await refund(`${run}-slow`, "slow");
await sleep(300); // now the payment is in progress
const restarts = (await status()).engine.restartsSeen;
check((await call("POST", "/demo/kill")).status === 202, "killed the engine in the middle of a payment");
check((await status()).engine.up === false, "the dashboard shows it as down");
check((await refund(`${run}-down`)).status === 503, "a refund sent now is told to retry");
check((await call("POST", "/demo/kill")).status === 429, "a second kill is refused");
const back = await until("the engine came back", async () => {
  const s = await status();
  return s.engine.up && s.engine.restartsSeen > restarts && s.engine;
});
check(back.health.recovery.interrupted_jobs >= 1, "recovery found the interrupted payment");
const again = await until("the interrupted refund finished", finished(slow.body.id));
check(
  again.job.state === "DONE" && again.events.some((e) => e.type === "RECOVERED"),
  "it was paid after recovery",
);
check((await payments(`${run}-slow`)).length === 1, "and only once");
check((await refund(`${run}-down`)).status === 201, "the retried refund is accepted");

for (const scenario of [
  "before_write",
  "disk_full",
  "after_write",
  "power_cut",
  "after_fsync",
  "after_payment",
  "before_done",
  "timeout",
  "lost_reply",
]) {
  check((await call("POST", "/lab", { scenario })).status === 202, `lab: ${scenario} started`);
  const done = await until("  it finished", async () => {
    const r = (await call("GET", "/lab")).body.run;
    return r.finished && r;
  });
  if (!done.passed) console.log(done.steps);
  check(done.passed && done.ledger.length === 1, "  it was paid exactly once");
}

if ((await call("GET", "/me")).body.owner) {
  check((await call("POST", "/admin/pause")).status === 200, "admin: paused the engine");
  const waiting = await refund(`${run}-wait`);
  await sleep(1500);
  check(
    (await call("GET", `/jobs/${waiting.body.id}`)).body.job.state === "PENDING",
    "a refund waits while paused",
  );
  check((await call("POST", `/jobs/${waiting.body.id}/cancel`)).status === 200, "it can be cancelled");
  check((await call("POST", "/admin/resume")).status === 200, "admin: resumed the engine");
  const rebuilt = await call("POST", "/admin/rebuild");
  check(
    rebuilt.body.identical === true,
    `the copy of ${rebuilt.body.after?.events} events was rebuilt and is identical`,
  );
}

// Another business with its own app: SDK, webhooks, refund link.
if ((await call("GET", "/me")).body.localWebhooks) {
  let secret;
  const events = [];
  let refuse = 1; // the first message is refused, so it has to come again
  const hook = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const event = readWebhook(body, req.headers["lognity-signature"], secret);
    if (refuse-- > 0) return void res.writeHead(500).end();
    events.push(event);
    res.end();
  });
  await new Promise((r) => hook.listen(0, process.env.HOOK_BIND ?? "127.0.0.1", r));
  const first = business;
  business = (await call("POST", "/businesses", { name: `Smoke ${run}` })).body.id;
  check(
    (await call("GET", `/jobs/${lost.body.id}`)).status === 404,
    "a new business cannot open the first one's refund",
  );
  check(
    (await call("PUT", "/business", { name: `Smoke ${run}`, daily_limit_cents: 100000 })).status === 200,
    "set a daily limit",
  );
  const { key } = (await call("POST", "/business/keys", { name: "smoke", can_write: true })).body;
  const added = await call("POST", "/business/webhooks", {
    url: `${process.env.HOOK_HOST ?? "http://127.0.0.1"}:${hook.address().port}/`,
  });
  check(added.status === 201, "connected an app with a webhook");
  secret = added.body.secret;
  const lognity = new Lognity({ apiKey: key, baseUrl: base });
  const order = { order_id: `O-${run}`, amount_cents: 700, currency: "INR", order_total_cents: 700 };
  const [one, two] = await Promise.all([1, 2].map(() => lognity.refund({ key: `${run}-sdk`, ...order })));
  check(one.id === two.id, "the SDK called twice and made one refund");
  await until("the SDK sees it paid", async () => (await lognity.get(one.id)).status === "done");
  const over = await lognity.refund({ key: `${run}-sdk2`, ...order }).catch((e) => e.code);
  check(over === "over_order_total", "a second refund for the same order is refused");
  await until(
    "signed webhooks arrived, also the refused one",
    async () => new Set(events.map((e) => e.type)).size === 2,
    30,
  );

  // All four kinds, and the address that older apps use.
  const kinds = [
    { type: "payment", amount_cents: 900, currency: "INR" },
    { type: "order" },
    { type: "message", note: "Your parcel is on its way" },
  ];
  for (const job of kinds) {
    const { id } = await lognity.create({ key: `${run}-${job.type}`, order_id: `K-${run}`, ...job });
    const end = await until(`a job of type ${job.type} is done`, async () => {
      const j = await lognity.get(id);
      return j.status === "done" && j.timeline.at(-1)?.event === "done" && j;
    });
    check(
      end.type === job.type && end.timeline[0].event === "created" && !!end.result_id,
      `  and its timeline starts with "created" and ends with "done"`,
    );
  }
  const old = await fetch(`${base}/v1/refunds/${one.id}`, {
    headers: { authorization: `Bearer ${key}` },
  }).then((r) => r.json());
  check(old.status === "paid" && old.payment_id, "the older /v1/refunds still answers in its own words");
  await until(
    "webhooks told about every kind",
    async () => new Set(events.filter((e) => e.type === "job.done").map((e) => e.data.job.type)).size === 4,
    30,
  );

  const { url } = await lognity.createLink({ ...order, order_id: `L-${run}` });
  const token = url.split("/r/")[1];
  cookie = ""; // the customer has no account
  await Promise.all(
    [1, 2, 3].map(() => call("POST", `/links/${token}/claim`, { reason: "It arrived damaged" })),
  );
  await until(
    "the customer's page shows the money",
    async () => (await call("GET", `/links/${token}`)).body.refund?.status === "paid",
  );
  // The list comes from the copy, which is a moment behind the engine.
  const made = await until("the refund is in the list", async () => {
    const { jobs } = await lognity.list({ order_id: `L-${run}` });
    return jobs.some((j) => j.status === "done") && jobs;
  });
  check(made.length === 1, "three presses made one refund");
  check(
    (await lognity.get(lost.body.id).catch((e) => e.code)) === "not_found",
    "and its key cannot read the first one's refund either",
  );
  check(first !== business, "the two businesses are different");
  hook.close();
} else if (process.env.HOOK_HOST)
  throw new Error("FAILED: HOOK_HOST is set, but the server runs without LOGNITY_LOCAL_WEBHOOKS=1");
else
  console.log(
    "SKIPPED the part about connected apps: start Lognity with LOGNITY_LOCAL_WEBHOOKS=1. In Docker, also set\n        HOOK_HOST=http://host.docker.internal (and HOOK_BIND=0.0.0.0 on Linux)",
  );
console.log("PASS");
process.exit(0);
