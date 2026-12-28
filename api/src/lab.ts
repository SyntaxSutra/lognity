import { randomBytes } from "node:crypto";
import type { EngineClient, Health, LedgerEntry, ProviderClient } from "./engine.js";
import { dashboardKey } from "./businesses.js";
import { carelessRefund } from "./careless.js";
import { EngineUnavailable } from "./engine.js";

export interface Scenario {
  id: string;
  fault?: string; // where the engine crashes
  simulate?: string; // what the provider does wrong
  twice?: boolean; // the same request arrives two times at once
  careless?: boolean; // ordinary code does the same, and is killed at the same moment
}
export const SCENARIOS: Scenario[] = [
  { id: "plain" },
  { id: "compare", fault: "after_payment", careless: true },
  { id: "double_click", twice: true },
  { id: "before_write", fault: "before_write" },
  { id: "after_write", fault: "after_write" },
  { id: "power_cut", fault: "power_cut" },
  { id: "disk_full", fault: "disk_full" },
  { id: "after_fsync", fault: "after_fsync" },
  { id: "after_payment", fault: "after_payment" },
  { id: "before_done", fault: "before_done" },
  { id: "timeout", simulate: "slow" },
  { id: "lost_reply", simulate: "lose_reply" },
];

export interface Step {
  at: number;
  code: "sent" | "saved" | "no_answer" | "crash" | "recovered" | "again" | "trouble" | "checked" | "result";
  who: "client" | "engine" | "provider" | "crash" | "recovery" | "result";
  text: string;
}
export interface LabRun {
  business: number; // only its members may see this run
  scenario: string;
  by: string;
  key: string;
  startedAt: number;
  finished: boolean;
  passed: boolean | null;
  jobId: string | null;
  steps: Step[];
  ledger: LedgerEntry[];
  careless: LedgerEntry[]; // what the same payment company did for the code without Lognity
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, seconds: number, test: () => Promise<T | false>): Promise<T> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(60)) {
    const value = await test().catch(() => false as const);
    if (value) return value;
  }
  throw new Error(`${what} did not happen within ${seconds} seconds`);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Plays the part of a careful client in front of a failing system, and writes
// down what it sees. One run at a time, because there is one engine.
export class Lab {
  last: LabRun | null = null;

  constructor(
    private readonly engine: EngineClient,
    private readonly provider: ProviderClient,
    private readonly onChange: () => void,
  ) {}

  get busy() {
    return this.last !== null && !this.last.finished;
  }

  start(scenario: Scenario, user: { id: number; email: string }, business: number): LabRun {
    if (this.busy) throw new Error("another experiment is still running");
    const run: LabRun = {
      business,
      scenario: scenario.id,
      by: user.email,
      key: dashboardKey(business, user.id, `lab-${randomBytes(6).toString("hex")}`),
      startedAt: Date.now(),
      finished: false,
      passed: null,
      jobId: null,
      steps: [],
      ledger: [],
      careless: [],
    };
    this.last = run;
    void this.play(run, scenario, user.id)
      .catch((err: Error) => {
        run.passed = false;
        this.say(run, "result", "result", `The experiment stopped: ${err.message}.`);
      })
      .finally(() => {
        run.finished = true;
        this.onChange();
      });
    return run;
  }

  private say(run: LabRun, who: Step["who"], code: Step["code"], text: string): void {
    run.steps.push({ at: Date.now(), who, code, text });
    this.onChange();
  }

  private async play(run: LabRun, scenario: Scenario, userId: number): Promise<void> {
    const before = await this.engine.health();
    const other = scenario.careless ? carelessRefund(this.provider) : null;
    other?.catch(() => undefined); // looked at below, when our own half is done
    const refund = {
      order_id: `LAB-${run.key.slice(-4).toUpperCase()}`,
      amount_cents: 49_900,
      currency: "INR",
      reason: "Guided demo",
      ...(scenario.simulate && { simulate: scenario.simulate }),
      user_id: userId,
      platform_id: run.business,
    };

    this.say(run, "client", "sent", `Sent a refund of ₹499.00 with key ${run.key}.`);
    try {
      const both = await Promise.all(
        Array.from({ length: scenario.twice ? 2 : 1 }, () =>
          this.engine.submit(run.key, refund, scenario.fault),
        ),
      );
      const { status, body } = both.find((r) => r.status === 201) ?? both[0]!;
      if (status !== 201) throw new Error(body.error ?? `HTTP ${status}`);
      run.jobId = body.id;
      this.say(run, "engine", "saved", `Accepted as ${body.id}. The request is safe on disk.`);
      if (scenario.twice)
        this.say(
          run,
          "client",
          "again",
          both.every((r) => r.body.id === body.id)
            ? `The same request arrived a second time. The engine answered with ${body.id} again and created nothing new.`
            : "The same request arrived a second time and got a different answer.",
        );
    } catch (err) {
      if (!(err instanceof EngineUnavailable)) throw err;
      this.say(
        run,
        "client",
        "no_answer",
        "No answer came back. The client cannot tell whether the refund was saved.",
      );
    }

    if (scenario.fault) {
      const now = await until("the restart", 60, async (): Promise<Health | false> => {
        const h = await this.engine.health().catch(() => null);
        if (!h && !run.steps.some((s) => s.who === "crash"))
          this.say(run, "crash", "crash", "The engine process ended.");
        return h !== null && h.boot_id !== before.boot_id && h;
      });
      if (!run.steps.some((s) => s.who === "crash"))
        this.say(run, "crash", "crash", "The engine process ended.");
      const r = now.recovery;
      this.say(
        run,
        "recovery",
        "recovered",
        `The engine restarted and read ${plural(r.replayed_records, "log record")} in ${r.took_ms.toFixed(1)} ms.` +
          (r.truncated_bytes > 0
            ? ` The last ${plural(r.truncated_bytes, "byte")} were a half-written record, so it cut them off.`
            : "") +
          (r.interrupted_jobs > 0
            ? ` ${plural(r.interrupted_jobs, "payment")} had no saved outcome, so it will ask the provider before doing anything else.`
            : ""),
      );
      const { status, body } = await this.engine.submit(run.key, refund);
      if (status >= 400) throw new Error(body.error);
      run.jobId = body.id;
      this.say(
        run,
        "client",
        "again",
        status === 200
          ? `Sent the same request again. The engine already had it as ${body.id} and created nothing new.`
          : `Sent the same request again. The first one was never saved, so the engine accepted it now as ${body.id}.`,
      );
    } else if (scenario.simulate) {
      this.say(
        run,
        "provider",
        "trouble",
        scenario.simulate === "slow"
          ? "The provider is slow. The engine will stop waiting before the money moves."
          : "The provider pays, but its reply is lost on the way back.",
      );
    }

    const job = await until("a final state", 60, async () => {
      const j = await this.engine.job(run.jobId!);
      return ["DONE", "DEAD", "CANCELLED"].includes(j.state) && j;
    });
    if (job.maybe_paid)
      this.say(
        run,
        "engine",
        "checked",
        job.attempts === 1
          ? "Asked the provider about this key instead of paying again. The payment was there."
          : `Asked the provider, which had no payment yet, so it tried again with the same key (${plural(job.attempts, "attempt")}).`,
      );
    if (scenario.simulate === "slow") await sleep(1500); // let the late first call arrive

    run.ledger = (await this.provider.ledger(run.key)).payments;
    if (other) run.careless = await other;
    run.passed = job.state === "DONE" && run.ledger.length === 1;
    const calls = run.ledger[0]?.calls ?? 0;
    this.say(
      run,
      "result",
      "result",
      `The job is ${job.state}. The provider's own ledger shows ${plural(run.ledger.length, "payment")} for this key` +
        (calls > 1 ? `, although it was asked to pay ${calls} times.` : "."),
    );
  }
}
