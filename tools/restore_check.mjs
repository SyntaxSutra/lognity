// Really tries a backup: sends jobs, saves in the middle, sends more, restores, and sends
// everything again. Every job must be there, and none may be paid twice.
//
//   node tools/restore_check.mjs http://localhost:8080
//
// Needs demo mode, and a Lognity THAT IS NOT YOURS, because the restore rolls it back.
// SAVE and RESTORE hold the two commands, if they are not the ones below. RESTORE gets
// the newest backup's folder as its last argument.
import { execSync, spawn } from "node:child_process";
import { readdirSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:8080";
const dir = process.env.BACKUPS ?? "backups";
const run = (command) => execSync(command, { stdio: ["ignore", "inherit", "inherit"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, text) => {
  console.log(ok ? "ok  " : "FAIL", text);
  if (!ok) process.exitCode = 1;
};

let cookie = "",
  business = {};
async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", cookie, ...business, ...headers },
    body: body && JSON.stringify(body),
  });
  cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  return { status: res.status, body: await res.json().catch(() => null) };
}
const login = {
  email: process.env.LOGNITY_EMAIL ?? "owner@example.com",
  password: process.env.LOGNITY_PASSWORD ?? "only-for-browser-tests",
};
if ((await call("POST", "/api/auth/login", login)).status !== 200)
  if ((await call("POST", "/api/auth/register", { ...login, business: "Restore check" })).status !== 201)
    throw new Error("cannot log in");
// A business of its own, so that nothing from earlier tests is in the way.
const made = await call("POST", "/api/businesses", { name: "Restore check" });
if (made.status !== 201) throw new Error(`cannot add a business: ${JSON.stringify(made.body)}`);
business = { "lognity-business": String(made.body.id) };
const { key } = (await call("POST", "/api/business/keys", { name: "restore check", can_write: true })).body;
await call("POST", "/api/business/webhooks", { url: "inbox:test" });

const stamp = Date.now().toString(36);
const name = (i) => `R${stamp}-${String(i).padStart(6, "0")}`;
const send = (i) =>
  call(
    "POST",
    "/v1/jobs",
    { type: "refund", order_id: name(i), amount_cents: 100 + i, currency: "INR", order_total_cents: 100 + i },
    { authorization: `Bearer ${key}`, "idempotency-key": `restore-${name(i)}` },
  );
const until = async (what, test, seconds = 60) => {
  for (let i = 0; i < seconds * 4; i++) {
    if (await test().catch(() => false)) return;
    await sleep(250);
  }
  throw new Error(`waited too long: ${what}`);
};
const done = async () => (await call("GET", `/api/jobs?q=R${stamp}&state=DONE`)).body.total;

let sent = 0,
  saving = true;
const accepted = new Map();
const sender = (async () => {
  for (let after = 0; saving || after < 100; sent++) {
    const { status, body } = await send(sent);
    if (status !== 201) throw new Error(`job ${sent} was not accepted: ${status}`);
    accepted.set(sent, body.id);
    if (!saving) after++;
  }
})();
await until("the first 100 jobs", async () => sent > 100);
const from = sent;
// Not execSync: the jobs must keep coming while the backup is made.
await new Promise((resolve, reject) =>
  spawn(process.env.SAVE ?? "bash tools/backup.sh save", { shell: true, stdio: "inherit" }).on(
    "close",
    (code) => (code ? reject(new Error("saving failed")) : resolve()),
  ),
);
console.log(`     jobs ${from} to ${sent} were sent while it was saving`);
saving = false;
await sender;
await until("all jobs are done", async () => (await done()) === sent);
check(sent > from, `${sent} jobs are done, and the last 100 or more came after the backup`);

run(
  `${process.env.RESTORE ?? "bash tools/backup.sh restore"} ${dir}/${readdirSync(dir)
    .filter((d) => d.endsWith("Z"))
    .sort()
    .at(-1)}`,
);
await until("Lognity is back", async () => (await call("GET", "/api/health")).body.ok, 90);
let last = -1;
await until("the copy is complete", async () => {
  const n = (await call("GET", `/api/jobs?q=R${stamp}`)).body.total;
  const same = n === last && n > 0;
  last = n;
  return same;
});
check(last >= from && last < sent, `the login still works, and the backup held ${last} of the ${sent} jobs`);

let moved = 0;
for (let i = sent - 1; i >= 0; i--) {
  // backwards, so the lost jobs get other numbers than before
  const { status, body } = await send(i); // what every client does when it is not sure
  if (status !== 200 && status !== 201) check(false, `job ${i} answered ${status} ${JSON.stringify(body)}`);
  if (body.id !== accepted.get(i)) moved++;
}
await until("everything is done again", async () => (await done()) === sent);
check(true, `after sending everything again all ${sent} are done (${moved} have a new job number)`);
const paid = new Map();
for (let block = 0; block * 100 < sent; block++)
  // the page shows 100 payments at a time
  for (const p of (await call("GET", `/api/ledger?q=R${stamp}-${String(block).padStart(4, "0")}`)).body
    .payments)
    paid.set(p.key, (paid.get(p.key) ?? 0) + 1);
check(
  paid.size === sent && [...paid.values()].every((n) => n === 1),
  `the payment company paid ${paid.size} different jobs, each one time`,
);
const twice = await call(
  "POST",
  "/v1/jobs",
  { type: "refund", order_id: name(0), amount_cents: 100, currency: "INR", order_total_cents: 100 },
  { authorization: `Bearer ${key}`, "idempotency-key": `again-${stamp}` },
);
check(twice.body.code === "over_order_total", "the money limits still remember what was refunded before");
console.log(process.exitCode ? "FAILED" : "PASS");
