// Deletes the copy of the engine's log and builds it again from the engine.
import { readConfig } from "./config.js";
import { rebuildCopy } from "./copier.js";
import { createPool } from "./db.js";
import { EngineClient } from "./engine.js";

const config = readConfig(process.env);
const pool = createPool(config.databaseUrl);
console.log(await rebuildCopy(pool, new EngineClient(config.engineUrl)));
await pool.end();
