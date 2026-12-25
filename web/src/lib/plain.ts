// Turns states, errors and events into sentences for people who have never seen
// this project. The original text stays available under Technical details.
import type { Job, JobEvent, JobState, JobType, LabRun } from "./api";

export const isSample = (key: string) => key.startsWith("u0:sample-");

export const sender = (key: string) =>
  isSample(key) ? "Sample" : /^p\d+:link-/.test(key) ? "Refund link" : /^p\d+:/.test(key) ? "Your app" : "Dashboard";

// Five labels for eight internal states.
export const GROUPS: { id: string; label: string; states: JobState[] }[] = [
  { id: "waiting", label: "Waiting", states: ["PENDING", "RETRY_WAIT"] },
  { id: "processing", label: "Processing", states: ["RUNNING", "UNKNOWN", "RECONCILING"] },
  { id: "done", label: "Done", states: ["DONE"] },
  { id: "attention", label: "Needs attention", states: ["DEAD"] },
  { id: "cancelled", label: "Cancelled", states: ["CANCELLED"] },
];

// How each kind of job is talked about. The engine treats them all the same.
export const KINDS: Record<JobType, {
  name: string; what: string; money: boolean;
  service: string; // who does it
  act: string; // "asked ... to <act>"
  done: string; ifDone: string; // the title, and "if <the money was already sent>"
  maybe: string; nothing: string; once: string;
}> = {
  refund: {
    name: "Refund", what: "Give money back to a customer", money: true, service: "payment company", act: "send the money",
    done: "Refund paid", ifDone: "the money was already sent", maybe: "The money may already have moved", nothing: "No money moved", once: "The customer was refunded only once.",
  },
  payment: {
    name: "Payment", what: "Collect a fee or a price", money: true, service: "payment company", act: "take the payment",
    done: "Payment made", ifDone: "the payment was already made", maybe: "The payment may already have gone through", nothing: "No money moved", once: "The customer paid only once.",
  },
  order: {
    name: "Order", what: "Place an order with a supplier", money: false, service: "order service", act: "place the order",
    done: "Order placed", ifDone: "the order was already placed", maybe: "The order may already have been placed", nothing: "No order was placed", once: "It was ordered only once.",
  },
  message: {
    name: "Message", what: "Send an email or a text message", money: false, service: "message service", act: "send the message",
    done: "Message sent", ifDone: "the message was already sent", maybe: "The message may already have been sent", nothing: "No message was sent", once: "It was sent only once.",
  },
};
export const TYPES = Object.keys(KINDS) as JobType[];

export interface Problem { what: string; next: string }

// What the service itself said, without our own prefixes.
const said = (error: string) => /^HTTP \d+: (?:Razorpay: )?(.+)$/.exec(error)?.[1];
const code = (error: string) => Number(/HTTP (\d{3})/.exec(error)?.[1] ?? 0);

export function cause(error: string | null, type: JobType = "refund"): string {
  const { service, name } = KINDS[type];
  const who = `The ${service}`;
  if (!error) return `${who} did not accept the ${name.toLowerCase()}`;
  if (error.startsWith("could not reach")) return `${who} could not be reached`;
  if (error.startsWith("no reply")) return `${who} did not answer in time`;
  if (error.startsWith("lookup failed")) return `${who} could not say whether it was already done`;
  const status = code(error);
  if (status === 429) return `${who} was too busy`;
  if (status === 503) return `${who} was not available`;
  if (status >= 500) return `${who} had a fault`;
  const reason = said(error);
  if (reason) return `${who} refused it: ${reason.replace(/\.$/, "")}`;
  return `${who} refused the ${name.toLowerCase()}`;
}

export function problem(job: Pick<Job, "last_error" | "maybe_paid" | "type">): Problem {
  const { service, name, maybe, nothing } = KINDS[job.type];
  const what = `${cause(job.last_error, job.type)}.`;
  if (job.maybe_paid) return { what: `${what} ${maybe}.`, next: "Press Retry. Lognity first asks if it was already done, so nothing happens twice." };
  const status = code(job.last_error ?? "");
  if (status >= 400 && status < 500 && status !== 429)
    return { what: `${what} ${nothing}.`, next: `Fix the reason above and send a new ${name.toLowerCase()}. Trying this one again would get the same answer.` };
  return { what: `${what} ${nothing}.`, next: `Wait until the ${service} works again, then press Retry.` };
}

// One or two sentences for the top of a job.
export function story(job: Job, events: Pick<JobEvent, "type" | "data">[]): string {
  const k = KINDS[job.type];
  const name = k.name.toLowerCase();
  const had = (type: string) => events.some((e) => e.type === type);
  const done = events.find((e) => e.type === "DONE");
  if (job.state === "DONE") {
    const trouble = had("RECOVERED") ? `The server stopped in the middle of this ${name}. ` : had("UNKNOWN") ? `The ${k.service}'s answer got lost. ` : "";
    if (trouble && done?.data.by_lookup) return `${trouble}Lognity asked before doing it again, and ${k.ifDone}. ${k.once}`;
    if (trouble) return `${trouble}Lognity asked before trying again, and then it worked.`;
    if (job.attempts > 1) return `It did not work at first. Lognity waited, tried ${job.attempts} times, and then it worked.`;
    return "It worked on the first try.";
  }
  if (job.state === "DEAD") return "Lognity tried several times and stopped. It needs you now.";
  if (job.state === "CANCELLED") return `This ${name} was cancelled before anything happened.`;
  if (job.state === "RETRY_WAIT") return "It did not work yet. Lognity tries again by itself, and waits a little longer each time.";
  if (job.state === "UNKNOWN" || job.state === "RECONCILING") return `The last answer was not clear, so Lognity asks if ${k.ifDone} before it does anything else.`;
  if (job.state === "RUNNING") return `Lognity is asking the ${k.service} to ${k.act}.`;
  return `The ${name} is saved and waits for its turn.`;
}

export function webhookProblem(error: string | null): Problem | null {
  if (!error) return null;
  const status = code(error);
  if (status === 404) return { what: "Your app has no page at this address.", next: "Check the last part of the URL and try again." };
  if (status === 400 || status === 401 || status === 403) return { what: "Your app refused the message.", next: "Check that it uses the signing secret shown here." };
  if (status >= 300 && status < 400) return { what: "This address sends visitors somewhere else.", next: "Enter the final address, often the one with https:// or www." };
  if (status) return { what: `Your app answered with an error (${status}).`, next: "Look into your app's own log, then try again." };
  if (/no answer/.test(error)) return { what: "Your app took longer than 10 seconds.", next: "Answer first and do the work afterwards." };
  if (/ENOTFOUND|EAI_AGAIN/.test(error)) return { what: "This web address does not exist.", next: "Check the URL for typing mistakes and try again." };
  if (/certificate|CERT|SSL|TLS/i.test(error)) return { what: "The address has no valid https certificate.", next: "Renew the certificate of your site and try again." };
  if (/public/.test(error)) return { what: "This address is inside a private network.", next: "Use a public https:// address, or the test inbox." };
  return { what: "Webhook address unreachable.", next: "Check the URL, check that your app is running, and try again." };
}

const paidTimes = (n: number) => (n === 1 ? "The customer was refunded only once." : `The payment company shows ${n} payments.`);

// The answer to "What happened?" after a demo. It relies on the payment
// company's own record, not on what we hoped for.
export function demoResult(run: LabRun): string {
  if (!run.passed)
    return run.ledger.length > 1
      ? `Something is wrong: ${paidTimes(run.ledger.length)}`
      : "The demo did not finish as expected. Check that every part is running, then try again.";
  const proof = paidTimes(run.ledger.length);
  switch (run.scenario) {
    case "plain": return `The refund was saved first and paid second. ${proof}`;
    case "double_click": return `The button was pressed twice. Lognity saw that both clicks were the same refund. ${proof}`;
    case "lost_reply": return `The money was sent, but the reply got lost. Lognity asked instead of paying again. ${proof}`;
    default: return `The server stopped right after the money was sent. When it came back, it asked before paying again. ${proof}`;
  }
}
