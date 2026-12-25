import { expect, it } from "vitest";
import { explain } from "./format";
import { cause, demoResult, GROUPS, KINDS, problem, story, TYPES, webhookProblem } from "./plain";

const job = (more: object) => ({ type: "refund", state: "DONE", attempts: 1, last_error: null, maybe_paid: false, ...more }) as any;
const technical = /HTTP|ECONN|idempoten|sequence|provider|engine|\bkey\b/i;

it("has one label for every state", () => {
  expect(GROUPS.flatMap((g) => g.states).sort()).toEqual(
    ["CANCELLED", "DEAD", "DONE", "PENDING", "RECONCILING", "RETRY_WAIT", "RUNNING", "UNKNOWN"]);
});

it("explains every failure without technical words, and says what to do", () => {
  for (const last_error of [null, "could not reach the provider: Connection", "no reply from the provider: Read", "HTTP 503",
    "HTTP 500", "HTTP 429: slow down", "HTTP 422: Razorpay: The id provided does not exist", "HTTP 400", "lookup failed: HTTP 500"])
    for (const maybe_paid of [true, false]) for (const type of TYPES) {
      const p = problem({ last_error, maybe_paid, type });
      expect(`${p.what} ${p.next}`).not.toMatch(technical);
      expect(p.next).toMatch(/Retry|send a new/);
    }
  expect(cause("HTTP 422: Razorpay: The id provided does not exist")).toContain("The id provided does not exist");
});

it("does not advise a retry that cannot work, unless money may have moved", () => {
  const last_error = "HTTP 422: the payment was made in INR, not USD";
  expect(problem({ last_error, maybe_paid: false, type: "refund" }).next).toContain("new refund");
  expect(problem({ last_error, maybe_paid: true, type: "refund" }).next).toContain("Retry");
});

it("says 'only once' only when the payment was found", () => {
  const crash = (by_lookup: boolean) => story(job({}), [{ type: "RECOVERED", data: {} }, { type: "DONE", data: { by_lookup } }]);
  expect(crash(true)).toContain("only once");
  expect(crash(false)).not.toContain("only once");
  expect(story(job({ state: "DEAD" }), [])).toContain("needs you");
});

it("never hides a double payment in the demo", () => {
  const run = (passed: boolean, n: number) => demoResult({ scenario: "plain", passed, ledger: Array(n).fill({}) } as any);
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
  const types = ["CREATED", "RUNNING", "UNKNOWN", "RECONCILING", "RETRY_WAIT", "RECOVERED", "DONE", "DEAD", "REQUEUED", "CANCELLED"];
  for (const type of ["order", "message"] as const) {
    const said = [
      ...states.flatMap((state) => [story(job({ type, state }), []), story(job({ type, state }), [{ type: "UNKNOWN", data: {} }, { type: "DONE", data: { by_lookup: true } }])]),
      ...types.map((t) => { const e = explain({ type: t, data: { error: "HTTP 503", by_lookup: true } }, type); return `${e.title}. ${e.detail}`; }),
      ...[true, false].map((maybe_paid) => Object.values(problem({ type, maybe_paid, last_error: "HTTP 422" })).join(" ")), cause(null, type),
    ].join(" ");
    expect(said).not.toMatch(/refund|money|pay|paid/i);
    expect(said).toContain(KINDS[type].service);
  }
});
