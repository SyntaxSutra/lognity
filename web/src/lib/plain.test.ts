import { expect, it } from "vitest";
import { explain } from "./format";
import {
  auditText,
  cause,
  demoResult,
  GROUPS,
  KINDS,
  patience,
  problem,
  story,
  troubles,
  TYPES,
  webhookProblem,
} from "./plain";

const job = (more: object) =>
  ({ type: "refund", state: "DONE", attempts: 1, last_error: null, maybe_paid: false, ...more }) as any;
const technical = /HTTP|ECONN|idempoten|sequence|provider|engine|\bkey\b/i;

it("has one label for every state", () => {
  expect(GROUPS.flatMap((g) => g.states).sort()).toEqual([
    "CANCELLED",
    "DEAD",
    "DONE",
    "PENDING",
    "RECONCILING",
    "RETRY_WAIT",
    "RUNNING",
    "UNKNOWN",
  ]);
});

it("explains every failure without technical words, and says what to do", () => {
  for (const last_error of [
    null,
    "could not reach the provider: Connection",
    "no reply from the provider: Read",
    "HTTP 503",
    "HTTP 500",
    "HTTP 429: slow down",
    "HTTP 422: Razorpay: The id provided does not exist",
    "HTTP 400",
    "lookup failed: HTTP 500",
  ])
    for (const maybe_paid of [true, false])
      for (const type of TYPES) {
        const p = problem({ last_error, maybe_paid, type });
        expect(`${p.what} ${p.next}`).not.toMatch(technical);
        expect(p.next).toMatch(/Retry|send a new/);
      }
  expect(cause("HTTP 422: Razorpay: The id provided does not exist")).toContain(
    "The id provided does not exist",
  );
});

it("does not advise a retry that cannot work, unless money may have moved", () => {
  const last_error = "HTTP 422: the payment was made in INR, not USD";
  expect(problem({ last_error, maybe_paid: false, type: "refund" }).next).toContain("new refund");
  expect(problem({ last_error, maybe_paid: true, type: "refund" }).next).toContain("Retry");
});

it("says 'only once' only when the payment was found", () => {
  const crash = (by_lookup: boolean) =>
    story(job({}), [
      { type: "RECOVERED", data: {} },
      { type: "DONE", data: { by_lookup } },
    ]);
  expect(crash(true)).toContain("only once");
  expect(crash(false)).not.toContain("only once");
  expect(story(job({ state: "DEAD" }), [])).toContain("needs you");
});

it("never hides a double payment in the demo", () => {
  const run = (passed: boolean, n: number) =>
    demoResult({ scenario: "plain", passed, ledger: Array(n).fill({}) } as any);
  expect(run(true, 1)).toContain("only once");
  expect(run(false, 2)).toContain("2 payments");
  expect(run(false, 0)).toContain("try again");
});

it("explains webhook errors", () => {
  expect(webhookProblem(null)).toBeNull();
  expect(webhookProblem("connect ECONNREFUSED 127.0.0.1:4000")!.what).toBe("Webhook address unreachable.");
  expect(webhookProblem("answered HTTP 404")!.what).toContain("no page");
  expect(webhookProblem("getaddrinfo ENOTFOUND shop.exmaple")!.next).toContain("typing");
});

it("never talks about money or refunds when the job is an order or a message", () => {
  const states = ["PENDING", "RUNNING", "UNKNOWN", "RETRY_WAIT", "DONE", "DEAD", "CANCELLED"];
  const types = [
    "CREATED",
    "RUNNING",
    "UNKNOWN",
    "RECONCILING",
    "RETRY_WAIT",
    "RECOVERED",
    "DONE",
    "DEAD",
    "REQUEUED",
    "CANCELLED",
  ];
  for (const type of ["order", "message"] as const) {
    const said = [
      ...states.flatMap((state) => [
        story(job({ type, state }), []),
        story(job({ type, state }), [
          { type: "UNKNOWN", data: {} },
          { type: "DONE", data: { by_lookup: true } },
        ]),
      ]),
      ...types.map((t) => {
        const e = explain({ type: t, data: { error: "HTTP 503", by_lookup: true } }, type);
        return `${e.title}. ${e.detail}`;
      }),
      ...[true, false].map((maybe_paid) =>
        Object.values(problem({ type, maybe_paid, last_error: "HTTP 422" })).join(" "),
      ),
      cause(null, type),
    ].join(" ");
    expect(said).not.toMatch(/refund|money|pay|paid/i);
    expect(said).toContain(KINDS[type].service);
  }
});

it("writes the audit log in sentences, without raw data", () => {
  const all = { available: true, latency_ms: 400, fail_percent: 40, delay_percent: 50, drop_percent: 5 };
  const said = [
    ["lab.run", "lost_reply", null],
    ["lab.run", "plain", null],
    ["provider.change", null, all],
    ["provider.change", null, { ...all, available: false }],
    ["engine.settings", null, { workers: 4, max_failures: 10, backoff_base_ms: 500, backoff_cap_ms: 30_000 }],
    ["copy.rebuild", null, { events: 41, identical: true }],
    ["user.role", "a@example.com", { role: "admin" }],
    ["user.invite", null, { role: "viewer" }],
    ["webhook.create", "inbox:test", null],
    [
      "business.change",
      "Kettle",
      {
        name: "Kettle",
        brand_color: "#112233",
        allowed_origins: ["https://a.example", "https://b.example"],
        daily_limit_cents: 500_000,
      },
    ],
    ["user.email", "on the server", null],
  ].map(([action, target, detail]) => auditText({ action, target, detail } as any));
  for (const text of said) expect(text).not.toMatch(/[{}_]|undefined|null|NaN|object/);
  expect(said[0]).toBe("Ran the test “Lost reply”");
  expect(said[4]).toBe(
    "Changed the retry settings: 10 attempts, the first wait 0.5 s, the longest 30 s, 4 workers",
  );
  expect(said[9]).toContain("daily limit 5,000");
  expect(
    auditText({
      action: "provider.change",
      target: null,
      detail: { available: true, latency_ms: 0, fail_percent: 0, delay_percent: 0, drop_percent: 0 },
    }),
  ).toContain("back to normal");
  expect(
    troubles({ available: true, latency_ms: 0, fail_percent: 0, delay_percent: 50, drop_percent: 0 }),
  ).toEqual(["50% of its answers come too late"]);
});

it("says how long a job is tried", () => {
  const s = { backoff_base_ms: 500, backoff_cap_ms: 30_000 };
  expect(patience({ ...s, max_failures: 5 })).toBe("3.8 to 7.5 seconds"); // 0.5 + 1 + 2 + 4
  expect(patience({ ...s, max_failures: 10 })).toBe("1 to 2 minutes");
  expect(patience({ ...s, max_failures: 1 })).toBe("");
});
