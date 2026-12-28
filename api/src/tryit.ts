import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { EngineClient, ProviderClient } from "./engine.js";
import { Lab, SCENARIOS, type LabRun } from "./lab.js";

export interface TryIt {
  engine: EngineClient;
  provider: ProviderClient;
}
export interface TryLimits {
  perVisitor?: number;
  perDay?: number;
}

// The public demo: anybody may kill this server, without an account. It is an engine of
// its own that holds nothing but these runs. A visitor can start one fixed experiment and
// read its result. They choose no amount, no name and no moment, and send no data.
export function tryRoutes(app: Express, own: TryIt | undefined, limits: TryLimits = {}): void {
  const { perVisitor = 12, perDay = 3000 } = limits;
  // The website lives at another address. No cookie is read here, so any page may ask.
  app.use("/api/try", (_req, res, next) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Cache-Control": "no-store",
    });
    next();
  });
  app.get(
    "/api/try",
    rateLimit({ windowMs: 60_000, limit: 120 }),
    (_req, res) => void res.json({ live: !!own }),
  );
  if (!own) return;

  const lab = new Lab(own.engine, own.provider, () => {});
  const compare = SCENARIOS.find((s) => s.id === "compare")!;
  const runs = new Map<string, LabRun>();
  const view = (id: string, run: LabRun) => ({
    id,
    startedAt: run.startedAt,
    finished: run.finished,
    passed: run.passed,
    steps: run.steps.map(({ at, code }) => ({ at, code })),
    ledger: run.ledger.map((p) => p.payment_id),
    careless: run.careless.map((p) => p.payment_id),
  });

  app.get(
    "/api/try/:id",
    rateLimit({ windowMs: 60_000, limit: 400, message: { error: "too many requests" } }),
    (req: Request, res: Response) => {
      const id = String(req.params.id);
      const run = runs.get(id);
      if (!run) return void res.status(404).json({ error: "this run is over. Start a new one" });
      res.json({ run: view(id, run) });
    },
  );
  app.post(
    "/api/try",
    rateLimit({
      windowMs: 10 * 60_000,
      limit: perVisitor,
      message: { error: "you killed it many times. Try again in a few minutes" },
    }),
    (_req, res, next) =>
      lab.busy ? void res.status(409).json({ error: "somebody else is killing it right now" }) : next(),
    // The log only grows, so there is an end to it for one day.
    rateLimit({
      windowMs: 86_400_000,
      limit: perDay,
      keyGenerator: () => "everybody",
      message: { error: "enough crashes for today" },
    }),
    (_req: Request, res: Response) => {
      if (lab.busy) return void res.status(409).json({ error: "somebody else is killing it right now" });
      const id = randomBytes(12).toString("hex");
      const run = lab.start(compare, { id: 0, email: "a visitor" }, 0);
      runs.set(id, run);
      if (runs.size > 50) runs.delete(runs.keys().next().value!);
      res.status(202).json({ run: view(id, run) });
    },
  );
}
