export interface EngineEvent {
  seq: number;
  type: string;
  job_id: string;
  data: Record<string, any>;
}
export interface EventPage {
  log_id: string;
  last_seq: number;
  events: EngineEvent[];
}
export interface Health {
  boot_id: string;
  started_ms: number;
  log_id: string;
  recovery: {
    snapshot_seq: number;
    replayed_records: number;
    truncated_bytes: number;
    interrupted_jobs: number;
    took_ms: number;
  };
}

export interface Settings {
  paused: boolean;
  max_failures: number;
  backoff_base_ms: number;
  backoff_cap_ms: number;
  workers: number;
}
export interface Stats {
  jobs: Record<string, number>;
  last_seq: number;
  snapshot_seq: number;
  fsyncs: number;
  settings: Settings;
  running: number;
  waiting: number;
  segments: { first_seq: number; bytes: number }[];
  cpu_seconds: number;
  memory_bytes: number;
  disk_free_bytes: number;
  disk_total_bytes: number;
  uptime_ms: number;
}
export interface Answer {
  status: number;
  body: any;
}

// No usable answer came back. A request may or may not have been carried out.
export class EngineUnavailable extends Error {}

class JsonClient {
  constructor(
    readonly baseUrl: string,
    private readonly timeoutMs = 5000,
  ) {}

  protected async call(path: string, init: RequestInit = {}): Promise<Answer> {
    try {
      const res = await fetch(this.baseUrl + path, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      return { status: res.status, body: await res.json() };
    } catch (err) {
      throw new EngineUnavailable("no answer", { cause: err });
    }
  }

  protected send(method: string, path: string, body: object, headers: Record<string, string> = {}) {
    return this.call(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  protected async get<T>(path: string): Promise<T> {
    const { status, body } = await this.call(path);
    if (status !== 200) throw new EngineUnavailable(`answered HTTP ${status} to ${path}`);
    return body as T;
  }
}

export class EngineClient extends JsonClient {
  stats = () => this.get<Stats>("/stats");
  find = (id: string) => this.call(`/jobs/${id}`); // also tells 404
  job = (id: string) => this.get<any>(`/jobs/${id}`);
  retry = (id: string, by: string) => this.send("POST", `/jobs/${id}/retry`, { by });
  cancel = (id: string, by: string) => this.send("POST", `/jobs/${id}/cancel`, { by });
  pause = (by: string) => this.send("POST", "/admin/pause", { by });
  resume = (by: string) => this.send("POST", "/admin/resume", { by });
  changeSettings = (s: object, by: string) => this.send("PUT", "/admin/settings", { ...s, by });
  health = () => this.get<Health>("/healthz");
  events = (after: number, limit = 1000) => this.get<EventPage>(`/events?after=${after}&limit=${limit}`);

  // `fault` makes the engine crash at that point of this one job (demo mode only).
  submit(key: string, payload: object, fault?: string) {
    return this.send("POST", "/jobs", payload, {
      "idempotency-key": key,
      ...(fault && { "x-fault": fault }),
    });
  }

  // The engine exits without replying, so a dropped connection means it worked.
  async crash(): Promise<{ killed: boolean; error?: string }> {
    try {
      const { body } = await this.call("/debug/crash", { method: "POST" });
      return { killed: false, error: body.error };
    } catch {
      return { killed: true };
    }
  }
}

export interface LedgerEntry {
  payment_id: string;
  key: string;
  job_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  reference: string;
  at: number;
  calls: number | null; // an adapter for a real company cannot know this
}
export interface Ledger {
  payments: LedgerEntry[];
  total: number;
  repeated_calls: number;
  complete?: boolean; // an adapter says so itself, because it sees only the newest lines
}
export interface Behaviour {
  kind?: string; // "simulator", or the name of a real payment company
  mode?: string;
  error?: string | null;
  available: boolean;
  latency_ms: number;
  fail_percent: number;
  delay_percent: number;
  drop_percent: number;
}

// The API reads the provider's ledger directly. It is evidence that does not
// come from the engine.
export class ProviderClient extends JsonClient {
  ledger = (q = "", limit = 100) => this.get<Ledger>(`/ledger?limit=${limit}&q=${encodeURIComponent(q)}`);
  behaviour = () => this.get<Behaviour>("/behaviour");
  changeBehaviour = (b: Behaviour) => this.send("PUT", "/behaviour", b);
}
