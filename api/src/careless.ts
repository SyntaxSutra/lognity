import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { LedgerEntry, ProviderClient } from "./engine.js";

// The other half of the comparison: ordinary code that pays and, after a crash, just
// tries again. It is a real process and it is really killed. It asks the same payment
// company as the engine, but it writes nothing down, so its second try has a new name.
const PROGRAM = `
const [url, key, dies] = process.argv.slice(1);
const res = await fetch(url + "/payments", {
  method: "POST",
  headers: { "content-type": "application/json", "idempotency-key": key, "x-job-id": "careless" },
  body: JSON.stringify({ order_id: "CARELESS", amount_cents: 49900, currency: "INR" }),
});
if (!res.ok) process.exit(1);
if (dies) process.kill(process.pid, "SIGKILL");
`;

function attempt(url: string, key: string, dies: boolean): Promise<"killed" | "finished" | "failed"> {
  return new Promise((resolve) => {
    // Nothing a visitor sends ends up here, and the program does not see our secrets.
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", PROGRAM, url, key, ...(dies ? ["dies"] : [])],
      { stdio: "ignore", env: {}, timeout: 20_000, windowsHide: true },
    );
    child.once("error", () => resolve("failed"));
    // Windows has no signals: a killed process ends with code 1 there.
    child.once("exit", (code, signal) =>
      resolve(
        signal === "SIGKILL" || (dies && process.platform === "win32")
          ? "killed"
          : code === 0
            ? "finished"
            : "failed",
      ),
    );
  });
}

export async function carelessRefund(provider: ProviderClient): Promise<LedgerEntry[]> {
  const name = `careless-${randomBytes(6).toString("hex")}`;
  if ((await attempt(provider.baseUrl, `${name}-1`, true)) !== "killed")
    throw new Error("the unprotected program did not run");
  if ((await attempt(provider.baseUrl, `${name}-2`, false)) !== "finished")
    throw new Error("the unprotected program did not finish");
  return (await provider.ledger(name)).payments;
}
