import { createApp } from "./app.js";
import { readConfig } from "./config.js";
import { Copier } from "./copier.js";
import { createPool, databaseReady, migrate } from "./db.js";
import { deleteAccount, describe } from "./delete-account.js";
import { EngineClient, ProviderClient } from "./engine.js";
import { listen } from "./listen.js";
import { LiveUpdates } from "./live.js";
import { Mailer, smtp } from "./mail.js";
import { Monitor } from "./monitor.js";
import { ownerLink } from "./owner-link.js";
import { loadSamplesWhenReady } from "./samples.js";
import { masterSecret } from "./secrets.js";
import { tidyOften } from "./tidy.js";
import { WebhookSender } from "./webhooks.js";

const config = readConfig(process.env);
const pool = createPool(config.databaseUrl);

const command = process.argv[2];
if (command) {
  // A command does its work and ends. It never starts a second server.
  try {
    if (command === "delete-account") {
      const [email, sure, more] = process.argv.slice(3);
      if (!email || (sure && sure !== "--yes") || more)
        throw new Error("write it like this: delete-account someone@example.com");
      console.log(`\n${describe(await deleteAccount(pool, email, sure === "--yes"), sure === "--yes")}\n`);
      process.exit(0);
    }
    if (command !== "owner-link")
      throw new Error(`there is no command "${command}". There are: owner-link and delete-account`);
    const link = await ownerLink(pool, config.publicUrl);
    if (!link) throw new Error("there is no account yet. Open the site to make the first one");
    console.log(
      `A new password for ${link.email}. The link works once, for one hour. Show it to nobody.\n\n  ${link.url}\n`,
    );
    process.exit(0);
  } catch (err) {
    const { code, message } = err as { code?: string; message: string };
    console.error(
      code === "ECONNREFUSED"
        ? "The database does not answer. Start Lognity first."
        : `That did not work: ${message}`,
    );
    process.exit(1);
  }
}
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

const tryIt = config.tryIt
  ? {
      engine: new EngineClient(config.tryIt.engineUrl),
      provider: new ProviderClient(config.tryIt.providerUrl),
    }
  : undefined;
const app = createApp(
  {
    pool,
    engine,
    provider,
    copier,
    monitor,
    live,
    tryIt,
    mail: config.mail && new Mailer(smtp(config.mail), config.publicUrl),
  },
  { ...config, master },
);
const webhooks = new WebhookSender(pool, master, config.localWebhooks, live.notify);
webhooks.start();
const stopTidying = tidyOften(pool);
const server = listen(app, config.port);
server.once("listening", () => console.log(`API on http://localhost:${config.port} demo=${config.demoMode}`));

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, async () => {
    stopping = true;
    server.close();
    server.closeAllConnections();
    stopTidying();
    monitor.stop();
    await Promise.all([copier.stop(), webhooks.stop()]);
    await pool.end();
  });
