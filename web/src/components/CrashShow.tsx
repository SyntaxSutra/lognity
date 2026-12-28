// The first thing to see: kill the server in the middle of a refund. The same test runs
// twice, once with code that just tries again and once with Lognity.
import { CircleCheck, CircleX, PlugZap, RotateCcw, Server, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Busy, downFor, type CrashRun, type CrashSource } from "../lib/crash";
import type { Crash3d } from "../lib/crash3d";
import { duration } from "../lib/format";
import { usePicture } from "../lib/use-picture";

const DONE = 7;
const PACE_MS = 1250; // time to see a step; the real thing is much faster
const PATIENCE_MS = 45_000;
const CARELESS = [
  "Waiting for a refund",
  "Gets a refund of ₹499",
  "Starts at once. Writes nothing down",
  "The bank pays",
  "Killed before it could note that",
  "Back, and remembers nothing",
  "Tries again, and the bank pays again",
  "The customer was paid twice",
];
const LOGNITY = [
  "Waiting for a refund",
  "Gets the same refund of ₹499",
  "Writes it in its log first",
  "The bank pays",
  "Killed before it could note that",
  "Back, and its log says: not finished",
  "Asks the bank first. It was paid already",
  "The customer was paid once",
];
const LINES = ["", "", "CREATED, RUNNING", "", "", "RECOVERED", "RECONCILING", "DONE"];
const plural = (n: number) => `${n} refund${n === 1 ? "" : "s"}`;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function CrashShow({
  source,
  off = "",
  compact = false,
  children,
}: {
  source: CrashSource | null;
  off?: string;
  compact?: boolean;
  children?: ReactNode;
}) {
  const [beat, setBeat] = useState(0);
  const [run, setRun] = useState<CrashRun | null>(null);
  const [drawn, setDrawn] = useState(""); // why this run is only a drawing
  const [queued, setQueued] = useState(false);
  const turn = useRef(0); // a newer run, or leaving the page, ends the older one
  const live = !!source && !drawn;
  const running = beat > 0 && beat < DONE;
  const failed = beat === DONE && live && !run?.passed;

  const kill = async () => {
    if (running || off) return;
    const mine = ++turn.current;
    setRun(null);
    setDrawn("");
    setQueued(false);
    setBeat(1);
    if (!source) return;
    const end = Date.now() + PATIENCE_MS;
    try {
      let now: CrashRun | null = null;
      while (!now && turn.current === mine)
        now = await source.start().catch(async (err: Error) => {
          if (!(err instanceof Busy) || Date.now() > end) throw err;
          setQueued(true); // one server, one crash at a time
          await wait(1200);
          return null;
        });
      while (now && turn.current === mine) {
        setQueued(false);
        setRun(now);
        if (now.finished) return;
        if (Date.now() > end) throw new Error("the server takes too long");
        await wait(350);
        now = await source.load(now.id);
      }
    } catch (err) {
      if (turn.current === mine) setDrawn((err as Error).message || "the server did not answer");
    }
  };
  const { host, picture, solid } = usePicture<Crash3d>((h, lost) =>
    import("../lib/crash3d").then((m) => m.openCrash(h, lost, () => void latest.current())),
  );
  const latest = useRef(kill);
  latest.current = kill;
  useEffect(() => () => void turn.current++, []);
  useEffect(() => picture.current?.show(beat), [beat, solid]);

  // The picture is slower than the server, but it never runs ahead of it.
  const has = (code: string) => !live || !!run?.steps.some((s) => s.code === code);
  const ready =
    beat === 3 ? has("crash") : beat === 4 ? has("recovered") : beat === 6 ? !live || !!run?.finished : true;
  useEffect(() => {
    if (!running || !ready) return;
    const timer = setTimeout(() => setBeat(beat + 1), PACE_MS);
    return () => clearTimeout(timer);
  }, [beat, running, ready]);

  const over = beat === DONE;
  const paid = [
    over && live && run ? run.careless.length : beat >= 6 ? 2 : beat >= 3 ? 1 : 0,
    over && live && run ? run.ledger.length : beat >= 3 ? 1 : 0,
  ] as const;
  const down = run && downFor(run);
  const says =
    beat === 0
      ? ""
      : over
        ? failed
          ? "The test did not finish"
          : `Without Lognity: 1 request, ${plural(paid[0])}. With Lognity: 1 request, ${plural(paid[1])}.`
        : queued
          ? "Somebody else is killing the server. You are next."
          : beat === 4
            ? "Both servers were killed."
            : beat === 5
              ? "Both servers are back."
              : "";

  return (
    <div data-crash={live ? "live" : "drawing"} data-beat={beat} className="relative">
      <div
        data-3d={solid ? "ready" : "flat"}
        className={`relative ${compact ? "h-52 sm:h-64" : "h-[clamp(8.5rem,calc(100svh-34.5rem),13rem)] sm:h-[clamp(10rem,calc(100svh-32.5rem),23rem)]" /* the red button stays in sight */}`}
      >
        <div ref={host} aria-hidden className={`absolute inset-0 ${solid ? "anim-fade" : "opacity-0"}`} />
        {!solid && (
          <div aria-hidden className="absolute inset-0 grid grid-cols-2 items-center">
            <Flat beat={beat} coins={paid[0]} bad={paid[0] > 1} />
            <Flat beat={beat} coins={paid[1]} log />
          </div>
        )}
      </div>
      <div className="relative grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-birch/15">
        <Lane
          name="Without Lognity"
          text={failed ? "The test did not finish" : CARELESS[beat]!}
          line={beat >= 2 ? "no log" : ""}
          count={paid[0]}
          over={over && !failed}
          good={paid[0] === 1}
          dead={beat === 4}
        />
        <Lane
          name="With Lognity"
          text={failed ? "The test did not finish" : LOGNITY[beat]!}
          line={
            LINES.slice(0, beat + 1)
              .filter(Boolean)
              .at(-1) ?? ""
          }
          count={paid[1]}
          over={over && !failed}
          good={paid[1] === 1}
          dead={beat === 4}
        />
      </div>
      <p className="sr-only" role="status">
        {says}
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <button
          type="button"
          disabled={running || !!off}
          onClick={() => void kill()}
          className={`flex h-13 items-center justify-center gap-2.5 rounded-lg bg-[#c9302a] px-7 text-lg font-semibold text-white outline-offset-4 transition hover:bg-[#b3261e] focus-visible:outline-birch active:scale-[0.97] disabled:cursor-default max-sm:w-full ${running ? "" : off ? "opacity-50" : beat === 0 ? "kill-glow" : ""}`}
        >
          {over ? (
            <RotateCcw className="size-5" aria-hidden />
          ) : (
            <PlugZap className={`size-5 ${running ? "animate-pulse" : ""}`} aria-hidden />
          )}
          {over
            ? "Kill it again"
            : !running
              ? "Kill the server"
              : queued
                ? "You are next"
                : beat < 4
                  ? "The money is moving"
                  : beat === 4
                    ? "Killed"
                    : "Coming back"}
        </button>
        <p className="max-w-[60ch] min-w-0 flex-1 basis-64 text-sm text-birch/85">
          {off ||
            (failed ? (
              "Nothing is wrong with your browser. The server was busy, so try it again."
            ) : over && live && run ? (
              <>
                This really happened. The engine process was killed
                {down !== null && <> and was back after {duration(down)}</>}. The bank's own record has{" "}
                {run.careless.length > 1 ? "payments" : "payment"}{" "}
                <b className="font-mono font-medium">{[...run.careless].reverse().join(" and ")}</b> without
                Lognity, and <b className="font-mono font-medium">{run.ledger.join(", ")}</b> with it.
              </>
            ) : drawn ? (
              `This time it is a drawing in your browser: ${drawn}.`
            ) : live ? (
              "This kills a real server. One click sends one refund to both, and stops both right after the bank paid. Play money only."
            ) : (
              "One click sends one refund to both, and stops both right after the bank paid. A drawing in your browser, no money moves."
            ))}
        </p>
        {children}
      </div>
    </div>
  );
}

function Lane({
  name,
  text,
  line,
  count,
  over,
  good,
  dead,
}: {
  name: string;
  text: string;
  line: string;
  count: number;
  over: boolean;
  good: boolean;
  dead: boolean;
}) {
  const Icon: LucideIcon = good ? CircleCheck : CircleX;
  return (
    <div
      className={`p-4 transition-colors duration-500 sm:px-6 sm:py-5 ${over ? (good ? "bg-[#14593f]" : "bg-[#7d1f19]") : dead ? "bg-[#3a1512]" : "bg-pine-deep"}`}
    >
      <h2 className="font-sans! text-sm font-semibold text-birch/85">{name}</h2>
      {over ? (
        <p className="display anim-pop mt-1 flex origin-left items-center gap-2 text-xl leading-tight font-semibold text-white sm:text-3xl">
          <Icon className="size-5 shrink-0 max-sm:hidden sm:size-7" aria-hidden />
          <span>
            1 request, <span className="whitespace-nowrap">{plural(count)}</span>
          </span>
        </p>
      ) : (
        <p className="display mt-1 text-xl leading-tight font-semibold text-birch tabular-nums sm:text-3xl">
          {plural(count)}
        </p>
      )}
      <p key={text} className="anim-rise mt-2 min-h-10 text-sm text-birch/90 sm:min-h-5 sm:text-base">
        {text}
      </p>
      <p className="mt-1 min-h-4 font-mono text-xs text-birch/75">{line}</p>
    </div>
  );
}

// Where a browser cannot show 3D.
const Flat = ({ beat, coins, bad, log }: { beat: number; coins: number; bad?: boolean; log?: boolean }) => (
  <div className="flex flex-col items-center gap-5">
    <span
      className={`relative grid size-24 place-items-center rounded-lg border-2 transition-all duration-500 sm:size-28 ${beat === 4 ? "translate-y-2 rotate-12 border-[#ff7a70] bg-[#3a1512] text-[#ff9c94]" : "border-birch/50 bg-pine text-birch"}`}
    >
      <Server className="size-11" />
      {log && beat >= 2 && (
        <span className="absolute -right-3 -bottom-3 rounded-sm bg-birch px-1.5 font-mono text-xs text-pine">
          log
        </span>
      )}
    </span>
    <span className="flex h-9 gap-2">
      {Array.from({ length: coins }, (_, i) => (
        <span
          key={i}
          className={`anim-pop grid size-9 place-items-center rounded-full font-semibold ${bad && i ? "bg-[#e0483b] text-white" : "bg-[#e3b04b] text-[#3a2a06]"}`}
        >
          ₹
        </span>
      ))}
    </span>
  </div>
);
