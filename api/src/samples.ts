// Example jobs for demo mode, so the first screen is not empty. They go
// through the engine like any other job, and only the simulator pays them.
import type { Pool } from "./db.js";
import type { EngineClient } from "./engine.js";
import type { JobType } from "./job.js";

export const SAMPLE_KEYS = "u0:sample-"; // no real user has the ID 0

const SAMPLES: [order: string, cents: number | null, simulate?: string, type?: JobType][] = [
  ["ORD-1036", 34_900],
  ["ORD-1037", 129_900, undefined, "payment"],
  ["ORD-1038", 64_000, "lose_reply"],
  ["ORD-1039", null, undefined, "order"],
  ["ORD-1040", 89_900, "fail_twice"],
  ["ORD-1041", 159_900, "always_fail"],
  ["ORD-1042", null, undefined, "message"],
];

export async function loadSamples(pool: Pool, engine: EngineClient): Promise<void> {
  if ((await pool.query("SELECT 1 FROM jobs LIMIT 1")).rowCount) return;
  if ((await engine.stats()).last_seq > 0) return; // the copy is only behind
  // The keys never change, so a second start in the middle adds nothing twice.
  for (const [order_id, amount_cents, simulate, type] of SAMPLES)
    await engine.submit(SAMPLE_KEYS + order_id, {
      order_id,
      ...(amount_cents !== null && { amount_cents, currency: "INR" }),
      reason: "Sample data",
      ...(simulate && { simulate }),
      ...(type && { type }),
    });
}

// The engine may start after the API.
export async function loadSamplesWhenReady(
  pool: Pool,
  engine: EngineClient,
  stopped: () => boolean,
): Promise<void> {
  for (let i = 0; i < 60 && !stopped(); ++i) {
    try {
      return await loadSamples(pool, engine);
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
