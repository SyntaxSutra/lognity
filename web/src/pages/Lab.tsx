import { CircleCheck, CircleX, FlaskConical, Play, Zap } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Route, STEPS, usePaced } from "../components/Route";
import { Button, Card, CardTitle, Empty, Mono, PageTitle } from "../components/ui";
import { api, type LabRun } from "../lib/api";
import { clock, money } from "../lib/format";
import { useAction, useCan, useGet, useMe, useOpenJob, useStatus } from "../lib/hooks";
import { EXPERIMENTS } from "../lib/plain";
import type { Track3d } from "../lib/track3d";
import { usePicture } from "../lib/use-picture";

const PACE_MS = 650; // the times beside the steps are the real ones

const STAGES = ["Request", "Write", "Sync to disk", "Pay", "Record", "Done"];
// `at` is the place on the line above: 1.5 is between Write and Sync.
const SCENARIOS = [
  {
    id: "before_write",
    at: 0.5,
    text: "The refund exists only in memory when the engine dies. The client gets no answer, so nothing was promised.",
  },
  {
    id: "disk_full",
    at: 1,
    text: "The write fails half-way and leaves a broken record. The engine stops instead of guessing.",
  },
  {
    id: "after_write",
    at: 1.5,
    text: "The bytes reached the operating system but not surely the disk. No answer was sent yet.",
  },
  {
    id: "power_cut",
    at: 1.5,
    text: "As above, and half of the unsynced bytes disappear. The engine must notice the torn record.",
  },
  {
    id: "after_fsync",
    at: 2.5,
    text: "The log says “about to pay”, but nothing was sent. The log alone cannot tell if money moved.",
  },
  {
    id: "after_payment",
    at: 3.4,
    text: "The hardest one. The money has moved, and the engine dies before it writes that down.",
  },
  {
    id: "before_done",
    at: 3.7,
    text: "The result is in memory, one step from the disk, when the engine dies.",
  },
  {
    id: "timeout",
    at: 3,
    text: "The provider answers too late. The engine cannot know if it will still pay.",
  },
  {
    id: "lost_reply",
    at: 3,
    text: "The provider pays, but the answer never arrives. Nobody crashes, and the outcome is still unclear.",
  },
].map((s) => ({ ...s, title: EXPERIMENTS[s.id]! }));

export function Lab() {
  const { demoMode } = useMe();
  const canRun = useCan("operator");
  const status = useStatus();
  const [picked, setPicked] = useState("after_payment");
  const run = useGet<{ run: LabRun | null }>("/lab").data?.run ?? null;
  const scenario = SCENARIOS.find((s) => s.id === picked)!;
  const running = !!run && !run.finished;
  // Runs that were over before this page opened are shown at once.
  const [opened] = useState(() => Date.now());
  const [mine, setMine] = useState(0);
  const watched = !!run && (run.startedAt === mine || run.startedAt > opened);
  const result = useRef<HTMLDivElement>(null);
  const start = useAction(async () => {
    const { run } = await api<{ run: LabRun }>("/lab", { method: "POST", body: { scenario: picked } });
    setMine(run.startedAt);
    if (window.innerWidth < 1280) result.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  });

  return (
    <>
      <PageTitle
        title="Crash Laboratory"
        note="Pick the exact moment of failure. The engine process really ends, restarts, and has to finish the refund without paying twice."
      />
      {!demoMode && (
        <p className="mb-6 text-sm text-warn-ink">
          Experiments are off because the server does not run in demo mode.
        </p>
      )}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.15fr]">
        <Card className="self-start p-5">
          <fieldset disabled={running}>
            <legend className="mb-3 font-semibold">Where should it fail?</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {SCENARIOS.map((s) => (
                <label
                  key={s.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-accent-ink ${picked === s.id ? "border-accent bg-accent/10 font-medium" : "border-line text-soft hover:border-muted/60"}`}
                >
                  <input
                    type="radio"
                    name="scenario"
                    className="accent-accent"
                    checked={picked === s.id}
                    onChange={() => setPicked(s.id)}
                  />
                  {s.title}
                </label>
              ))}
            </div>
          </fieldset>
          <CrashPoint at={scenario.at} off={running} onPick={(at) => setPicked((now) => nearest(at, now))} />
          <p key={scenario.id} className="anim-rise mb-5 min-h-10 text-sm text-soft">
            {scenario.text}
          </p>
          <Button
            tone="primary"
            icon={Play}
            busy={running || start.isPending}
            disabled={!demoMode || !canRun || !status?.engine.up || status.paused}
            onClick={() => start.mutate()}
            className="w-full"
          >
            {running ? "Experiment running" : "Run experiment"}
          </Button>
          {status?.paused && (
            <p className="mt-2 text-sm text-warn-ink">Resume the engine in Settings first.</p>
          )}
        </Card>
        <div ref={result} className="min-w-0 scroll-mt-20">
          <Result run={run} watched={watched} />
        </div>
      </div>
      <p className="mt-6 max-w-[75ch] text-sm text-muted">
        What this does not prove: ending a process is not the same as losing power, because the operating
        system keeps unsynced data. “Power cut” imitates that loss by cutting the file. A disk that lies about
        having saved data can still lose it.
      </p>
    </>
  );
}

const nearest = (at: number, now: string) => {
  const gap = Math.min(...SCENARIOS.map((s) => Math.abs(s.at - at)));
  // Two of them can fail at the same place. A second click takes the other one.
  const here = SCENARIOS.filter((s) => Math.abs(s.at - at) <= gap + 0.001);
  return here[(here.findIndex((s) => s.id === now) + 1) % here.length]!.id;
};

// In 3D, and clickable. The list above does the same for the keyboard and screen readers.
function CrashPoint({ at, off, onPick }: { at: number; off: boolean; onPick: (at: number) => void }) {
  const pick = useRef(onPick);
  pick.current = (x) => !off && onPick(x);
  const { host, picture, solid } = usePicture<Track3d>((h, lost) =>
    import("../lib/track3d").then((m) => m.openTrack(h, lost, (x) => pick.current(x))),
  );
  useEffect(() => picture.current?.strike(at), [at, solid]);
  return (
    <div data-3d={solid ? "ready" : "flat"} className="my-4">
      {!solid && <FlatPoint at={at} />}
      <div
        ref={host}
        aria-hidden
        className={`relative h-32 sm:h-40 ${solid ? "anim-fade" : "pointer-events-none -mb-32 opacity-0 sm:-mb-40"}`}
      />
      {solid && (
        <div aria-hidden className="grid grid-cols-6 text-center text-xs leading-tight sm:text-[13px]">
          {STAGES.map((s, i) => (
            <span key={s} className={`transition-colors ${i < at ? "text-ink" : "text-muted"}`}>
              {s}
            </span>
          ))}
        </div>
      )}
      {solid && (
        <p aria-hidden className="mt-2 text-center text-xs text-muted">
          {off ? "Running this one now" : "Click the track to choose another moment"}
        </p>
      )}
    </div>
  );
}

function FlatPoint({ at }: { at: number }) {
  const still = useReducedMotion();
  const x = (i: number) => 34 + i * 86.4;
  return (
    <svg
      viewBox="0 0 500 92"
      className="w-full"
      role="img"
      aria-label={`Failure point on the way from request to done`}
    >
      <line x1={x(0)} x2={x(5)} y1="38" y2="38" stroke="var(--color-line)" strokeWidth="2" />
      <line x1={x(0)} x2={x(at)} y1="38" y2="38" stroke="var(--color-accent)" strokeWidth="3" />
      {STAGES.map((s, i) => (
        <g key={s}>
          <circle
            cx={x(i)}
            cy="38"
            r="8"
            fill={i < at ? "var(--color-accent)" : "var(--color-raised)"}
            stroke={i < at ? "var(--color-accent)" : "var(--color-muted)"}
            strokeWidth="1.5"
          />
          <text
            x={x(i)}
            y="72"
            textAnchor="middle"
            className={`text-[13px] ${i < at ? "fill-ink" : "fill-muted"}`}
          >
            {s}
          </text>
        </g>
      ))}
      <g
        style={{
          transform: `translate(${x(at)}px, 38px)`,
          transition: "transform .35s cubic-bezier(.2,.8,.2,1)",
        }}
      >
        {!still && (
          <circle r="13" fill="none" stroke="var(--color-bad)">
            <animate attributeName="r" values="13;24" dur="1.4s" repeatCount="indefinite" />
            <animate attributeName="opacity" values=".8;0" dur="1.4s" repeatCount="indefinite" />
          </circle>
        )}
        <circle r="13" fill="var(--color-bad)" stroke="var(--color-card)" strokeWidth="2.5" />
        <Zap x="-7.5" y="-7.5" width="15" height="15" color="#fff" fill="#fff" />
      </g>
    </svg>
  );
}

const WHO: Record<LabRun["steps"][number]["who"], [string, string]> = {
  client: ["Client", "bg-accent"],
  engine: ["Engine", "bg-accent"],
  provider: ["Provider", "bg-warn"],
  crash: ["Crash", "bg-bad"],
  recovery: ["Recovery", "bg-ok"],
  result: ["Result", "bg-ok"],
};

function Result({ run, watched }: { run: LabRun | null; watched: boolean }) {
  const [, openJob] = useOpenJob();
  const { steps, ended } = usePaced(run, PACE_MS, watched);
  if (!run)
    return (
      <Card className="h-full p-5">
        <Route at={null} bad={false} done={false} />
        <Empty icon={FlaskConical} title="No experiment yet">
          Run one, and every step appears here as it happens.
        </Empty>
      </Card>
    );
  const now = steps.at(-1) && STEPS[steps.at(-1)!.code];
  const Icon = run.passed ? CircleCheck : CircleX;
  return (
    <Card>
      <CardTitle
        title={EXPERIMENTS[run.scenario] ?? run.scenario}
        note={`Started ${clock(run.startedAt)} by ${run.by}`}
      >
        {run.jobId && ended && <Button onClick={() => openJob(run.jobId)}>Full history</Button>}
      </CardTitle>
      <div className="px-5 pb-5">
        <Route at={now?.at ?? null} bad={!!now?.bad || (ended && !run.passed)} done={ended && !!run.passed} />
      </div>
      <RecoveryPath key={run.startedAt} run={run} steps={steps} ended={ended} />
      <ol className="px-5 pb-5" aria-live="polite">
        {steps.map((s, i) => {
          const [who, dot] = WHO[s.who];
          return (
            <li key={i} className="anim-rise relative flex gap-3 pb-4 text-sm last:pb-0">
              {i < steps.length - 1 && (
                <span className="absolute top-4 left-[4.5px] h-full w-px bg-line" aria-hidden />
              )}
              <span
                className={`relative mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-card ${s.who === "result" && !run.passed ? "bg-bad" : dot}`}
                aria-hidden
              />
              <div className="min-w-0 flex-1">
                <p className="flex justify-between gap-3">
                  <span className="font-medium">{who}</span>
                  <span className="text-muted tabular-nums">
                    +{((s.at - run.startedAt) / 1000).toFixed(2)} s
                  </span>
                </p>
                <p className="break-words text-soft">{s.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {!ended && (
        <p className="animate-pulse px-5 pb-5 text-sm text-soft">
          {steps.at(-1)?.code === "crash" ? "Waiting for the engine to come back" : "Working on it"}
        </p>
      )}
      {ended && (
        <div
          role="status"
          className={`anim-rise border-t p-5 ${run.passed ? "border-ok/50 bg-ok/10" : "border-bad/50 bg-bad/10"} rounded-b-md`}
        >
          <p
            className={`flex items-center gap-2 text-lg font-semibold ${run.passed ? "text-ok-ink" : "text-bad-ink"}`}
          >
            <Icon className="size-5" aria-hidden />
            {run.passed ? "Paid exactly once" : "Not finished"}
          </p>
          {run.ledger.map((p) => (
            <p key={p.payment_id} className="mt-1 text-sm text-soft">
              The provider's ledger: <Mono className="text-ink">{p.payment_id}</Mono>,{" "}
              {money(p.amount_cents, p.currency)}, asked {p.calls} time{p.calls === 1 ? "" : "s"}.
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}

// Lights up each phase when the run has reached it.
function RecoveryPath({ run, steps, ended }: { run: LabRun; steps: LabRun["steps"]; ended: boolean }) {
  const has = (who: string) => steps.some((s) => s.who === who);
  const quiet = ["plain", "double_click"].includes(run.scenario); // started on Home, and nothing fails
  const crashing = !["timeout", "lost_reply"].includes(run.scenario);
  const phases = quiet
    ? ([
        ["Request sent", has("client")],
        ["Outcome settled", ended],
      ] as const)
    : crashing
      ? ([
          ["Request sent", has("client")],
          ["Engine stopped", has("crash")],
          ["Log replayed", has("recovery")],
          ["Outcome settled", ended],
        ] as const)
      : ([
          ["Request sent", has("client")],
          ["Answer lost", has("provider")],
          ["Outcome settled", ended],
        ] as const);
  const next = phases.findIndex(([, done]) => !done);
  return (
    <ol className="mx-5 mb-5 flex gap-1.5" aria-label="Progress">
      {phases.map(([name, done], i) => (
        <li key={name} className="flex-1 text-xs">
          <span
            className={`mb-1.5 block h-1.5 rounded-full transition-colors duration-300 ${done ? (name === "Engine stopped" || name === "Answer lost" ? "bg-bad" : "bg-ok") : i === next ? "animate-pulse bg-accent" : "bg-raised"}`}
          />
          <span className={done ? "text-ink" : "text-muted"}>{name}</span>
        </li>
      ))}
    </ol>
  );
}
