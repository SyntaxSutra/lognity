// Attacks a running Lognity the way a stranger would, over the network only.
// Use it on a test copy, never on somebody else's server: it adds accounts and
// businesses, and it locks an account for 15 minutes.
// Usage: LOGNITY_EMAIL=... LOGNITY_PASSWORD=... node tools/attack.mjs [http://localhost:8080]
import { connect } from "node:net";

const base = process.argv[2] ?? "http://localhost:8080";
const { hostname, port } = new URL(base);
const run = Date.now().toString(36);
let failed = 0;
let mineCookie, business; // the login of the person who runs this, and a business to play in
const check = (ok, text, more = "") => {
  console.log(`${ok ? "ok  " : "HOLE"} ${text}${ok ? "" : `  ${more}`}`);
  if (!ok) failed++;
};
async function call(method, path, { body, cookie, headers = {}, raw } = {}) {
  const res = await fetch(base + path, {
    method,
    redirect: "manual",
    headers: {
      ...(body !== undefined && { "content-type": "application/json" }),
      ...(cookie && { cookie }),
      ...(cookie && cookie === mineCookie && { "lognity-business": String(business) }),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* a page */
  }
  return { status: res.status, headers: res.headers, text, json };
}
// The exact bytes, for what fetch() would tidy up.
const wire = (text) =>
  new Promise((done) => {
    let got = "";
    const s = connect(Number(port || 80), hostname, () => s.write(text));
    s.setTimeout(3000, () => s.destroy());
    s.on("data", (d) => (got += d))
      .on("close", () => done(got))
      .on("error", () => done(got));
  });
const cookies = (res) => res.headers.getSetCookie();
const jar = (res) =>
  cookies(res)
    .map((c) => c.split(";")[0])
    .join("; ");

const login = await call("POST", "/api/auth/login", {
  body: { email: process.env.LOGNITY_EMAIL, password: process.env.LOGNITY_PASSWORD },
});
if (login.status !== 200) throw new Error(`cannot log in: ${login.status} ${login.text}`);
const cookie = jar(login);
const me = (await call("GET", "/api/me", { cookie })).json;
if (!me.owner) throw new Error("log in as the owner of the server");
business = (await call("POST", "/api/businesses", { cookie, body: { name: `Attack ${run}` } })).json.id;
mineCookie = cookie;

console.log("\nAccounts and other ways to log in");
{
  const setup = (await call("GET", "/api/setup")).json;
  const back = "/api/auth/with/google/callback";
  const forged = [];
  for (const [path, headers] of [
    [back, {}],
    [`${back}?code=x&state=y`, {}],
    [`${back}?code=x&state=y`, { cookie: "lognity_signin=y" }],
    [`${back}?code=x&state=${"%27"}%20OR%201=1--`, { cookie: "lognity_signin=' OR 1=1--" }],
  ]) {
    const res = await call("GET", path, { headers });
    const to = res.headers.get("location") ?? "";
    if (
      cookies(res).some((c) => /^lognity_session=[^;]/.test(c)) ||
      (setup.signIn.length ? !/^\/login\?problem=/.test(to) : res.status !== 404)
    )
      forged.push(`${path} ${res.status} ${to}`);
  }
  check(!forged.length, "a made-up answer from Google logs nobody in", forged.join(", "));
  if (setup.signIn.length) {
    const start = await call("POST", "/api/auth/with/google/start", {
      body: { redirect_uri: "https://evil.example", invite: undefined },
    });
    check(start.status === 400, "nobody can choose where Google sends the person back to", `${start.status}`);
    const url = new URL(
      (await call("POST", "/api/auth/with/google/start", { body: {}, headers: { host: "evil.example" } }))
        .json.url,
    );
    check(
      url.searchParams.get("redirect_uri").startsWith(me.publicUrl),
      "not even with a made-up host name",
      url.searchParams.get("redirect_uri"),
    );
    check(
      !/secret/i.test(JSON.stringify([setup, me, url.toString()])),
      "the secret for Google stays on the server",
    );
  }
  const body = {
    email: `stranger-${run}@example.com`,
    password: "three quiet words",
    business: "Stranger",
    owner: true,
    role: "admin",
    business_id: 1,
  };
  const made = await call("POST", "/api/auth/register", { body });
  if (setup.signup) {
    const stranger = jar(made);
    const who = (await call("GET", "/api/me", { cookie: stranger })).json;
    check(
      who.owner === false && who.businesses.length === 1 && who.businesses[0].name === "Stranger",
      "a new account owns nothing but its own business, whatever it asks for",
      JSON.stringify(who),
    );
    const reached = [];
    for (const b of me.businesses)
      if (
        (await call("GET", "/api/jobs", { cookie: stranger, headers: { "lognity-business": String(b.id) } }))
          .status !== 403
      )
        reached.push(b.id);
    for (const [m, p] of [
      ["POST", "/api/admin/pause"],
      ["PUT", "/api/admin/settings"],
      ["POST", "/api/demo/kill"],
      ["PUT", "/api/provider"],
      ["POST", "/api/admin/rebuild"],
      ["GET", "/api/system"],
    ])
      if ((await call(m, p, { cookie: stranger, body: m === "GET" ? undefined : {} })).status !== 403)
        reached.push(p);
    check(!reached.length, "it reaches no other business and no control of the server", reached.join(", "));
  } else check(made.status === 403, "a stranger cannot create an account", `${made.status}`);
}

console.log("\nGetting in without a login");
{
  const doors = [
    "/api/me",
    "/api/overview",
    "/api/status",
    "/api/jobs",
    "/api/events",
    "/api/stream",
    "/api/checklist",
    "/api/ledger",
    "/api/provider",
    "/api/system",
    "/api/business",
    "/api/admin/users",
    "/api/admin/audit",
    "/api/lab",
    "/v1/jobs",
    "/v1/refunds",
  ];
  const open = [];
  for (const path of doors)
    for (const headers of [
      {},
      { cookie: "lognity_session=AAAA" },
      { cookie: `lognity_session=${"A".repeat(43)}` },
      { authorization: "Bearer lk_test_made_up" },
      { "x-forwarded-for": "127.0.0.1", "x-original-url": path },
    ]) {
      const { status } = await call("GET", path, { headers });
      if (status !== 401) open.push(`${path} ${status}`);
    }
  check(!open.length, `${doors.length} doors stay shut, also with made-up cookies and keys`, open.join(", "));
  const token = /lognity_session=([^;]+)/.exec(cookie)[1];
  const bent = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
  check(
    (await call("GET", "/api/me", { cookie: `lognity_session=${bent}` })).status === 401,
    "a real login cookie with one letter changed is worth nothing",
  );
  const session = cookies(login).find((c) => c.startsWith("lognity_session"));
  check(
    /HttpOnly/i.test(session) &&
      /SameSite=Strict/i.test(session) &&
      (!base.startsWith("https") || /Secure/i.test(session)),
    "scripts and other sites cannot use the login cookie",
    session.replace(/=[^;]+/, "=..."),
  );
  const fixed = await call("POST", "/api/auth/login", {
    cookie: "lognity_session=chosen-by-the-attacker",
    body: { email: process.env.LOGNITY_EMAIL, password: process.env.LOGNITY_PASSWORD },
  });
  check(
    !jar(fixed).includes("chosen-by-the-attacker") && jar(fixed) !== cookie,
    "every login gets a new session",
  );
}

console.log("\nBecoming somebody else");
{
  const join = await call("POST", "/api/auth/register", {
    body: { email: `thief-${run}@example.com`, password: "three quiet words", invite: "A".repeat(43) },
  });
  check(join.status === 404, "a made-up invitation does not work", `${join.status}`);
  const poison = await call("POST", "/api/admin/invites", {
    cookie,
    body: { role: "viewer" },
    headers: { "x-forwarded-host": "evil.example", forwarded: "host=evil.example" },
  });
  check(
    poison.status === 201 && !poison.json.url.includes("evil"),
    "invitation links cannot be bent to another site",
    poison.text,
  );

  const secret = poison.json.url.split("#")[1];
  const viewer = await call("POST", "/api/auth/register", {
    body: {
      email: `viewer-${run}@example.com`,
      password: "three quiet words",
      invite: secret,
      owner: true,
      role: "admin",
    },
  });
  const small = jar(viewer);
  const mine = (await call("GET", "/api/me", { cookie: small })).json;
  check(
    mine.owner === false && mine.business.role === "viewer",
    "an invited viewer stays a viewer, whatever they send",
    JSON.stringify(mine),
  );
  const forbidden = [
    ["POST", "/api/jobs", { type: "refund", order_id: "X", amount_cents: 100, currency: "INR" }],
    ["POST", "/api/admin/invites", { role: "admin" }],
    ["POST", "/api/business/keys", { name: "x", can_write: true }],
    ["GET", "/api/business/keys"],
    ["PUT", "/api/business", { name: "taken" }],
    ["POST", "/api/businesses", { name: "taken" }],
    ["POST", "/api/admin/pause"],
    ["POST", "/api/admin/rebuild"],
    ["PUT", "/api/admin/settings", {}],
    ["PUT", "/api/provider", {}],
    ["POST", "/api/demo/kill"],
    ["GET", "/api/admin/audit"],
    ["GET", "/api/admin/users"],
  ];
  const slipped = [];
  for (const [method, path, body] of forbidden) {
    const { status } = await call(method, path, {
      body,
      cookie: small,
      headers: { "idempotency-key": `a-${run}-${path.length}` },
    });
    if (![403, 404].includes(status)) slipped.push(`${method} ${path} ${status}`);
  }
  check(
    !slipped.length,
    `a viewer cannot do any of ${forbidden.length} things that need more rights`,
    slipped.join(", "),
  );
  const other = await call("GET", "/api/overview", {
    cookie: small,
    headers: { "lognity-business": "999999" },
  });
  check(other.status === 403, "nobody can choose a business they do not belong to", `${other.status}`);
}

console.log("\nPoisoned input");
{
  const evil = [
    "' OR '1'='1",
    "'; DROP TABLE users; --",
    "1); SELECT pg_sleep(4); --",
    "' UNION SELECT password_hash FROM users --",
    "%' AND 1=(SELECT pg_sleep(4)) AND '%'='",
    "\\'; SELECT 1",
    "${7*7}{{7*7}}",
    "../../../../etc/passwd",
  ];
  const bad = [];
  for (const text of evil) {
    const q = encodeURIComponent(text);
    for (const path of [
      `/api/jobs?q=${q}`,
      `/api/jobs?state=${q}`,
      `/api/jobs?from=${q}`,
      `/api/jobs/${q}`,
      `/api/events?type=${q}`,
      `/api/ledger?q=${q}`,
      `/api/overview?days=${q}`,
      `/api/links/${q}`,
    ]) {
      const start = Date.now();
      const { status, text: answer } = await call("GET", path, { cookie });
      if (status >= 500 || Date.now() - start > 3000 || /password_hash|argon2id|syntax error/i.test(answer))
        bad.push(`${path} ${status}`);
    }
  }
  check(!bad.length, `${evil.length * 8} tries to smuggle in database commands`, bad.join(", "));
  const word = await call("POST", "/api/auth/login", { body: { email: { $gt: "" }, password: { $gt: "" } } });
  check(word.status === 400, "objects in place of an email and password are refused", `${word.status}`);
  const proto = await call("PUT", "/api/business", {
    cookie,
    raw: '{"__proto__":{"owner":true},"constructor":{"prototype":{"owner":true}}}',
    headers: { "content-type": "application/json" },
  });
  check([400, 422].includes(proto.status), "hidden JavaScript fields are refused", `${proto.status}`);
  const broken = [
    ["{", 400],
    [`{"a":"${"x".repeat(20_000)}"}`, 413],
    ["[".repeat(8000) + "]".repeat(8000), 400],
    ['{"email":"a\\u0000@b.co","password":"x"}', 400],
  ];
  const wrong = [];
  for (const [raw, wanted] of broken) {
    const { status } = await call("POST", "/api/auth/login", {
      raw,
      headers: { "content-type": "application/json" },
    });
    if (status !== wanted) wrong.push(`${raw.slice(0, 12)} ${status}, not ${wanted}`);
  }
  check(!wrong.length, "broken, huge and deeply nested requests get a clean refusal", wrong.join(", "));
  const card = await call("POST", "/api/jobs", {
    cookie,
    headers: { "idempotency-key": `card-${run}` },
    body: {
      type: "refund",
      order_id: "X",
      amount_cents: 100,
      currency: "INR",
      card_number: "4111111111111111",
    },
  });
  check(card.status === 400, "a card number is not accepted", `${card.status}`);
}

console.log("\nFiles and other sites");
{
  const leaks = [];
  for (const path of [
    "/.env",
    "/.git/config",
    "/server.mjs",
    "/package.json",
    "/../api/server.mjs",
    "/..%2f..%2f.env",
    "/%2e%2e/%2e%2e/.env",
    "/assets/../../.env",
    "/migrations/001_init.sql",
  ]) {
    const answer = await wire(`GET ${path} HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`);
    if (/LOGNITY_SECRET|DATABASE_URL|CREATE TABLE|\[core\]|"dependencies"/.test(answer)) leaks.push(path);
  }
  const page = await call("GET", "/login");
  for (const [, file] of page.text.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g))
    if ((await call("GET", `${file}.map`)).text.startsWith("{")) leaks.push(`${file}.map`);
  check(!leaks.length, "no settings, source code or folders above the website can be read", leaks.join(", "));
  const csp = page.headers.get("content-security-policy") ?? "";
  const script = /script-src ([^;]+)/.exec(csp)?.[1] ?? "";
  check(
    script === "'self'" && /object-src 'none'/.test(csp) && /base-uri 'self'/.test(csp),
    "the browser is told to run only Lognity's own scripts",
    csp,
  );
  check(
    page.headers.get("x-content-type-options") === "nosniff" &&
      /frame-ancestors 'self'/.test(csp) &&
      page.headers.get("referrer-policy") === "no-referrer" &&
      !page.headers.get("x-powered-by"),
    "no hidden frames around the pages, and nothing told about the server",
  );
  const jump = await wire(
    `GET //evil.example/%2e%2e HTTP/1.1\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`,
  );
  check(
    !/^location: (https?:)?\/\/evil/im.test(jump),
    "a link to Lognity cannot jump to another site",
    jump.slice(0, 200),
  );
  const cross = [];
  for (const site of ["cross-site", "same-site"])
    cross.push(
      (
        await call("POST", "/api/admin/invites", {
          cookie,
          body: { role: "admin" },
          headers: { "sec-fetch-site": site, origin: "https://evil.example" },
        })
      ).status,
    );
  cross.push(
    (
      await call("POST", "/api/admin/invites", {
        cookie,
        raw: '{"role":"admin"}',
        headers: { "content-type": "text/plain" },
      })
    ).status,
  );
  check(
    cross[0] === 403 && cross[1] === 403 && cross[2] >= 400,
    "another site cannot press buttons in your name",
    cross.join(" "),
  );
  const cors = await call("GET", "/api/me", { cookie, headers: { origin: "https://evil.example" } });
  check(
    !cors.headers.get("access-control-allow-origin") && cors.headers.get("cache-control") === "no-store",
    "another site cannot read answers, and no cache keeps them",
  );
}

{
  console.log("\nUsing the server to reach inside");
  if (me.localWebhooks) console.log("SKIPPED: this server allows local webhooks (LOGNITY_LOCAL_WEBHOOKS=1)");
  else {
    const inside = [
      "http://127.0.0.1/",
      "https://127.0.0.1/",
      "https://localhost/",
      "https://10.0.0.1/",
      "https://192.168.1.1/",
      "https://172.16.0.1/",
      "https://169.254.169.254/latest/meta-data/",
      "https://[::1]/",
      "https://[::ffff:127.0.0.1]/",
      "https://[fd00::1]/",
      "https://2130706433/",
      "https://0x7f000001/",
      "https://0177.0.0.1/",
      "https://0/",
      "https://127.1/",
      "file:///etc/passwd",
      "gopher://127.0.0.1/",
      "https://user:pass@127.0.0.1/",
      "https://metadata.google.internal/",
      "https://postgres:5432/",
      "https://localhost./",
    ];
    const through = [];
    for (const url of inside) {
      const { status } = await call("POST", "/api/business/webhooks", { cookie, body: { url } });
      if (status !== 400) through.push(`${url} ${status}`);
    }
    check(
      !through.length,
      `${inside.length} webhook addresses inside the network are refused`,
      through.join(", "),
    );
  }
}

console.log("\nGuessing and flooding");
{
  const time = async (email) => {
    const start = performance.now();
    await call("POST", "/api/auth/login", { body: { email, password: "a wrong guess" } });
    return performance.now() - start;
  };
  const known = [],
    unknown = [];
  for (let i = 0; i < 6; i++) {
    known.push(await time(process.env.LOGNITY_EMAIL));
    unknown.push(await time(`nobody-${i}-${run}@example.com`));
  }
  const middle = (a) => a.sort((x, y) => x - y)[3];
  const ratio = middle(known) / middle(unknown);
  check(
    ratio > 0.6 && ratio < 1.7,
    `the time of a refusal does not tell who has an account (${middle(known).toFixed(0)} and ${middle(unknown).toFixed(0)} ms)`,
  );
  const live = await Promise.all(
    Array.from({ length: 40 }, async () => {
      const stop = new AbortController();
      const res = await fetch(`${base}/api/stream`, { headers: { cookie }, signal: stop.signal });
      return { status: res.status, stop, res }; // an answer that nobody keeps closes its connection
    }),
  );
  const held = live.filter((s) => s.status === 200).length;
  live.forEach((s) => s.stop.abort());
  check(held <= 20, `one login can hold ${held} live connections, not 40`);
  let refused = 0;
  for (let i = 0; i < 40 && !refused; i++)
    if (
      (
        await call("POST", "/api/auth/login", {
          body: { email: process.env.LOGNITY_EMAIL, password: `guess ${i}` },
        })
      ).status === 429
    )
      refused = i + 1;
  check(refused > 0, `guessing passwords is stopped (after ${refused} more tries)`);
  const fake = await call("POST", "/api/auth/login", {
    headers: { "x-forwarded-for": "203.0.113.77" },
    body: { email: process.env.LOGNITY_EMAIL, password: "one more" },
  });
  check(fake.status === 429, "a made-up address does not reset the count", `${fake.status}`);
  check((await call("GET", "/api/health")).status === 200, "the server still runs after all of this");
}
console.log(failed ? `\n${failed} HOLES` : "\nPASS: nothing got through");
process.exit(failed ? 1 : 0);
