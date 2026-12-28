import { api, type LabRun } from "./api";
import { TRY_AT } from "./site";

// One run of "kill the server": the same refund with Lognity and with code that just tries again.
export interface CrashRun {
  id: string;
  finished: boolean;
  passed: boolean | null;
  steps: { at: number; code: LabRun["steps"][number]["code"] }[];
  ledger: string[]; // payment numbers at the bank, with Lognity
  careless: string[]; // and without it
}
export interface CrashSource {
  start(): Promise<CrashRun>;
  load(id: string): Promise<CrashRun>;
}
export class Busy extends Error {}

const TIMEOUT_MS = 8000;
async function ask(path: string, method = "GET"): Promise<CrashRun> {
  // No headers of our own, so that a browser lets the website ask another address.
  const res = await fetch(`${TRY_AT}/api/try${path}`, {
    method,
    credentials: "omit",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json();
  if (res.status === 409) throw new Busy(body.error);
  if (!res.ok) throw new Error(body.error ?? "the server did not answer");
  return body.run;
}
// The public demo, for anybody.
export const publicCrash: CrashSource = { start: () => ask("", "POST"), load: (id) => ask(`/${id}`) };
export const publicCrashIsLive = () =>
  TRY_AT === undefined
    ? Promise.resolve(false)
    : fetch(`${TRY_AT}/api/try`, { credentials: "omit", signal: AbortSignal.timeout(TIMEOUT_MS) })
        .then((r) => r.json())
        .then(
          (b) => b.live === true,
          () => false,
        );

// The engine of this dashboard, in demo mode.
const own = ({ run }: { run: LabRun }): CrashRun => ({
  id: String(run.startedAt),
  finished: run.finished,
  passed: run.passed,
  steps: run.steps,
  ledger: run.ledger.map((p) => p.payment_id),
  careless: run.careless.map((p) => p.payment_id),
});
export const ownCrash: CrashSource = {
  start: () => api<{ run: LabRun }>("/lab", { method: "POST", body: { scenario: "compare" } }).then(own),
  load: (id) =>
    api<{ run: LabRun }>("/lab")
      .then(own)
      .then((run) => {
        if (run.id !== id) throw new Error("another experiment took its place");
        return run;
      }),
};

export const downFor = (run: CrashRun): number | null => {
  const at = (code: string) => run.steps.find((s) => s.code === code)?.at;
  const [down, up] = [at("crash"), at("recovered")];
  return down !== undefined && up !== undefined ? up - down : null;
};
