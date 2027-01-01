export type JobState =
  "PENDING" | "RUNNING" | "UNKNOWN" | "RECONCILING" | "RETRY_WAIT" | "DONE" | "DEAD" | "CANCELLED";
export type JobType = "refund" | "payment" | "order" | "message";
export type Role = "viewer" | "operator" | "admin";

export interface Business {
  id: number;
  name: string;
  role: Role; // what I may do there
}
export interface Me {
  email: string;
  owner: boolean; // runs the server that all businesses share
  business: Business | null; // the one on screen
  businesses: Business[];
  demoMode: boolean;
  publicUrl: string;
  localWebhooks: boolean;
  hasPassword: boolean;
  connected: string[]; // google, github
  signIn: { id: string; name: string }[]; // what the server offers
  signup: boolean;
  signupPassword: boolean; // or only with the platforms in signIn
  secondStep: boolean; // a code after the password
  canEmail: boolean; // the server can send links by itself
}
export interface Job {
  id: string;
  type: JobType;
  key: string;
  state: JobState;
  order_id: string;
  amount_cents: number | null;
  currency: string | null;
  reason: string | null;
  simulate: string | null;
  attempts: number;
  failures: number;
  lookups: number;
  maybe_paid: boolean;
  next_run_at: string | null;
  payment_id: string | null;
  payment_reference: string | null;
  test: boolean; // a demo, an experiment or sample data
  last_error: string | null;
  created_at: string;
  updated_at: string;
}
export interface JobEvent {
  seq: number;
  type: string;
  job_id: string;
  job_type?: JobType; // only in lists of many jobs
  at: string;
  data: Record<string, any>;
}
export interface EngineStatus {
  up: boolean;
  since: number;
  lastDowntimeMs: number | null;
  restartsSeen: number;
  interrupted: number; // jobs of this business that the last restart cut off
}
export interface Status {
  now: number;
  engine: EngineStatus;
  paused: boolean;
  providerUp: boolean;
  simulator: boolean; // no real payment company
  simulating: Behaviour | null; // the trouble it makes right now
  dead: number;
  alert: { failed: number; minutes: number; error: string | null; type: JobType } | null;
  notices: { seq: number; type: string; job_id: string; job_type: JobType | null; at: string }[];
}
export interface Overview {
  counts: Partial<Record<JobState, number>>;
  latency: { p50: number | null; p95: number | null; p99: number | null; jobs: number; retried: number };
  days: number[]; // how many jobs came in on each day that was asked for
  recent: Job[];
  tests: number;
  only_tests: boolean; // no real job yet, so the numbers are about tests
}
export interface Payment {
  payment_id: string;
  key: string;
  job_id: string;
  type: JobType;
  amount_cents: number | null;
  currency: string | null;
  status: string;
  reference: string;
  at: number;
  calls: number | null;
  match: "matched" | "different" | "pending" | "failed";
}
export interface Ledger {
  payments: Payment[];
  total: number;
  repeated_calls: number;
  missing: {
    total: number;
    jobs: Pick<Job, "id" | "order_id" | "type" | "amount_cents" | "currency" | "created_at">[];
  };
}
export interface Behaviour {
  kind?: string;
  mode?: string;
  error?: string | null;
  available: boolean;
  latency_ms: number;
  fail_percent: number;
  delay_percent: number;
  drop_percent: number;
}
export interface EngineSettings {
  paused: boolean;
  max_failures: number;
  backoff_base_ms: number;
  backoff_cap_ms: number;
  workers: number;
}
export interface Sample {
  at: number;
  completed_per_s: number;
  fsyncs_per_s: number;
  cpu_percent: number;
  memory_bytes: number;
  log_bytes: number;
  running: number;
  waiting: number;
}
export interface System {
  samples: Sample[];
  cores: number;
  stats: {
    last_seq: number;
    snapshot_seq: number;
    settings: EngineSettings;
    running: number;
    waiting: number;
    segments: { first_seq: number; bytes: number }[];
    disk_free_bytes: number;
    disk_total_bytes: number;
    uptime_ms: number;
  } | null;
}
export interface LabRun {
  scenario: string;
  by: string;
  key: string;
  startedAt: number;
  finished: boolean;
  passed: boolean | null;
  jobId: string | null;
  steps: {
    at: number;
    code: "sent" | "saved" | "no_answer" | "crash" | "recovered" | "again" | "trouble" | "checked" | "result";
    who: "client" | "engine" | "provider" | "crash" | "recovery" | "result";
    text: string;
  }[];
  ledger: Payment[];
  careless: Payment[]; // for the same refund without Lognity
}
export interface JobInput {
  type: JobType;
  order_id: string;
  amount_cents?: number;
  currency?: string;
  note?: string;
  payment_reference?: string;
  simulate?: string;
}
export interface JobReply {
  id: string;
  key: string;
  state: JobState;
}

export class ApiError extends Error {
  constructor(
    readonly status: number, // 0 = no answer at all
    message: string,
  ) {
    super(message);
  }
  get canRetry() {
    return [0, 502, 503, 504].includes(this.status);
  }
}

// Which business this tab shows. Each request names it, so two tabs can show two
// businesses, and a refund cannot be sent from the wrong one.
let business: number | null = null;
const SAVED = "business";
export function showBusiness(id: number): void {
  business = id;
}
export const businessHeader = (): Record<string, string> => {
  const id = business ?? (typeof localStorage === "undefined" ? null : localStorage.getItem(SAVED));
  return id ? { "lognity-business": String(id) } : {};
};
// A full reload, so that nothing of the old business stays on screen or in memory.
export function openBusiness(id: number, path = "/app"): void {
  showBusiness(id);
  // Only a choice is saved, for the next page that opens. Saving what a tab happens to show
  // would undo what somebody has just chosen in another tab.
  localStorage.setItem(SAVED, String(id));
  window.location.assign(path);
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; key?: string } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...businessHeader(),
        ...(init.body !== undefined && { "content-type": "application/json" }),
        ...(init.key && { "idempotency-key": init.key }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(
      0,
      "Lognity did not answer. Check your connection and that it is running, then try again.",
    );
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  // An admin removed this person while the page was open. Start again with what is left.
  if (body.code === "not_member") window.location.assign("/app");
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status}).`);
  return body as T;
}

// Not crypto.randomUUID(): browsers offer it only on HTTPS and localhost.
export const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// One click means one key. If no answer arrives, the same request is sent again
// with the same key, so it cannot create a second job.
export async function sendJob(
  input: JobInput,
  key: string,
  onRetry: (attempt: number) => void,
  { tries = 30, waitMs = 1000 } = {},
): Promise<JobReply> {
  for (let attempt = 1; ; ++attempt) {
    try {
      return await api<JobReply>("/jobs", { method: "POST", body: input, key });
    } catch (err) {
      if (!(err instanceof ApiError) || !err.canRetry || attempt >= tries) throw err;
      onRetry(attempt);
      await pause(waitMs);
    }
  }
}
