import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

export function createPool(connectionString: string): Pool {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (err) => console.error("database connection lost:", err.message));
  return pool;
}

// After a power cut PostgreSQL repairs itself first, and says no until that is finished.
const NOT_YET = new Set(["57P03", "57P01", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"]);
export async function databaseReady(
  pool: Pick<Pool, "query">,
  patienceMs = 120_000,
  pauseMs = 500,
): Promise<void> {
  const end = Date.now() + patienceMs;
  for (let tries = 0; ; tries++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (err: any) {
      // Waiting does not cure a wrong password or name.
      if (!NOT_YET.has(err.code) || Date.now() >= end) throw err;
      if (tries === 0) console.log("waiting for the database:", err.message || err.code);
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}

export async function inTransaction<T>(pool: Pool, work: (c: Client) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch((e: Error) => (broken = e));
    throw err;
  } finally {
    client.release(broken);
  }
}

// Runs each .sql file in migrations/ once, in name order.
export async function migrate(pool: Pool): Promise<void> {
  const dir = new URL("../migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  await inTransaction(pool, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(710001)"); // two API copies may start together
    await c.query("CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)");
    const done = new Set((await c.query("SELECT name FROM migrations")).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      await c.query(await readFile(new URL(file, dir), "utf8"));
      await c.query("INSERT INTO migrations (name) VALUES ($1)", [file]);
    }
  });
}
