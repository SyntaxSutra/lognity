import { createApp } from "./app.js";
import { readConfig } from "./config.js";
import { Copier } from "./copier.js";
import { createPool, databaseReady, migrate } from "./db.js";
import { EngineClient, ProviderClient } from "./engine.js";
import { LiveUpdates } from "./live.js";
import { Monitor } from "./monitor.js";
import { loadSamplesWhenReady } from "./samples.js";
import { masterSecret } from "./secrets.js";
import { WebhookSender } from "./webhooks.js";

const config = readConfig(process.env);
const pool = createPool(config.databaseUrl);
await databaseReady(pool);
await migrate(pool);
const master = await masterSecret(pool, config.secret);

const engine = new EngineClient(config.engineUrl);
const provider = new ProviderClient(config.providerUrl);
const live = new LiveUpdates();
const copier = new Copier(pool, engine);
copier.on("change", live.notify);
copier.start();
const monitor = new Monitor(engine, provider, live.notify);
monitor.start();
let stopping = false;
if (config.samples) void loadSamplesWhenReady(pool, engine, () => stopping);

const app = createApp({ pool, engine, provider, copier, monitor, live }, { ...config, master });
const webhooks = new WebhookSender(pool, master, config.localWebhooks, live.notify);
webhooks.start();
const server = app.listen(config.port, () =>
  console.log(`API on http://localhost:${config.port} demo=${config.demoMode}`),
);

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => {
    stopping = true;
    server.close();
    server.closeAllConnections();
    monitor.stop();
    await Promise.all([copier.stop(), webhooks.stop()]);
    await pool.end();
  });
