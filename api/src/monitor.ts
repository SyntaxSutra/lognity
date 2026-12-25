import { availableParallelism } from "node:os";
import type { Behaviour, EngineClient, ProviderClient, Stats } from "./engine.js";

export interface Sample {
  at: number;
  completed_per_s: number;
  fsyncs_per_s: number;
  cpu_percent: number; // of one core
  memory_bytes: number;
  log_bytes: number;
  running: number;
  waiting: number;
}

const INTERVAL_MS = 2000;
const KEEP = 450; // 15 minutes

// Asks the engine for its numbers every two seconds and keeps the last 15
// minutes in memory. For longer history, point Prometheus at the engine.
export class Monitor {
  readonly samples: Sample[] = [];
  latest: Stats | null = null;
  providerUp = false;
  behaviour: Behaviour | null = null; // what the simulator is set to do wrong
  readonly cores = availableParallelism();
  private previous: { at: number; stats: Stats } | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly engine: EngineClient,
    private readonly provider: ProviderClient,
    private readonly onChange: () => void,
  ) {}

  start(): void {
    const loop = async () => {
      await this.sample();
      this.timer = setTimeout(loop, INTERVAL_MS);
    };
    void loop();
  }
  stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  async sample(): Promise<void> {
    this.behaviour = await this.provider.behaviour().catch(() => null);
    this.providerUp = this.behaviour?.available ?? false;
    try {
      const stats = await this.engine.stats();
      const at = Date.now();
      const old = this.previous;
      this.latest = stats;
      this.previous = { at, stats };
      // After a restart the counters begin at zero again, so skip one sample.
      if (old && stats.uptime_ms > old.stats.uptime_ms) {
        const s = (at - old.at) / 1000;
        this.samples.push({
          at,
          completed_per_s: Math.max(0, (stats.jobs.DONE ?? 0) - (old.stats.jobs.DONE ?? 0)) / s,
          fsyncs_per_s: (stats.fsyncs - old.stats.fsyncs) / s,
          cpu_percent: ((stats.cpu_seconds - old.stats.cpu_seconds) / s) * 100,
          memory_bytes: stats.memory_bytes,
          log_bytes: stats.segments.reduce((sum, x) => sum + x.bytes, 0),
          running: stats.running,
          waiting: stats.waiting,
        });
        if (this.samples.length > KEEP) this.samples.shift();
      }
      this.onChange();
    } catch {
      this.previous = null; // the engine is down; the copier reports that
    }
  }
}
