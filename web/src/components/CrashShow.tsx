// The first thing to see: kill the server in the middle of a refund. The same test runs
// twice, once with code that just tries again and once with Lognity.
import { CircleCheck, CircleX, PlugZap, RotateCcw, Server, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { downFor, type CrashSource } from "../lib/crash";
import type { Crash3d } from "../lib/crash3d";
import { duration } from "../lib/format";
import { useCrash } from "../lib/use-crash";
import { usePicture } from "../lib/use-picture";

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
  const { beat, run, drawn, queued, live, running, over, failed, paid, start } = useCrash(source, off);
  const { host, picture, solid } = usePicture<Crash3d>((h, lost) =>
    import("../lib/crash3d").then((m) => m.openCrash(h, lost, () => void latest.current())),
  );
  const latest = useRef(start);
  latest.current = start;
  useEffect(() => picture.current?.show(beat), [beat, solid]);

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
        className={`relative ${compact ? "h-28 sm:h-36" : "h-[clamp(8.5rem,calc(100svh-34.5rem),13rem)] sm:h-[clamp(10rem,calc(100svh-32.5rem),23rem)]" /* the red button stays in sight */}`}
      >
        <div ref={host} aria-hidden className={`absolute inset-0 ${solid ? "anim-fade" : "opacity-0"}`} />
        {!solid && (
          <div aria-hidden className="absolute inset-0 grid grid-cols-2 items-center">
            <Flat small={compact} beat={beat} coins={paid[0]} bad={paid[0] > 1} />
            <Flat small={compact} beat={beat} coins={paid[1]} log />
          </div>
        )}
      </div>
      <div className="relative grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-birch/15">
        <Lane
          small={compact}
          name="Without Lognity"
          text={failed ? "The test did not finish" : CARELESS[beat]!}
          line={beat >= 2 ? "no log" : ""}
          count={paid[0]}
          over={over && !failed}
          good={paid[0] === 1}
          dead={beat === 4}
        />
        <Lane
          small={compact}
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
      <div className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${compact ? "mt-4" : "mt-5"}`}>
        <button
          type="button"
          disabled={running || !!off}
          onClick={() => void start()}
          className={`flex items-center justify-center gap-2.5 rounded-lg bg-[#c9302a] ${compact ? "h-11 px-5" : "h-13 px-7 text-lg"} font-semibold text-white outline-offset-4 transition hover:bg-[#b3261e] focus-visible:outline-birch active:scale-[0.97] disabled:cursor-default max-sm:w-full ${running ? "" : off ? "opacity-50" : beat === 0 ? "kill-glow" : ""}`}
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
  small,
  name,
  text,
  line,
  count,
  over,
  good,
  dead,
}: {
  small: boolean;
  name: string;
  text: string;
  line: string;
  count: number;
  over: boolean;
  good: boolean;
  dead: boolean;
}) {
  const Icon: LucideIcon = good ? CircleCheck : CircleX;
  const size = small ? "sm:text-2xl" : "mt-1 sm:text-3xl";
  return (
    <div
      className={`transition-colors duration-500 ${small ? "p-3 sm:px-5" : "p-4 sm:px-6 sm:py-5"} ${over ? (good ? "bg-[#14593f]" : "bg-[#7d1f19]") : dead ? "bg-[#3a1512]" : "bg-pine-deep"}`}
    >
      <h2 className="font-sans! text-sm font-semibold text-birch/85">{name}</h2>
      {over ? (
        <p
          className={`display anim-pop flex origin-left items-center gap-2 text-xl leading-tight font-semibold text-white ${size}`}
        >
          <Icon className={`shrink-0 max-sm:hidden ${small ? "size-5" : "size-7"}`} aria-hidden />
          <span>
            1 request, <span className="whitespace-nowrap">{plural(count)}</span>
          </span>
        </p>
      ) : (
        <p className={`display text-xl leading-tight font-semibold text-birch tabular-nums ${size}`}>
          {plural(count)}
        </p>
      )}
      <p
        key={text}
        className={`anim-rise min-h-10 text-sm text-birch/90 sm:min-h-5 ${small ? "mt-1" : "mt-2 sm:text-base"}`}
      >
        {text}
      </p>
      <p className="mt-1 min-h-4 font-mono text-xs text-birch/75">{line}</p>
    </div>
  );
}

// Where a browser cannot show 3D.
const Flat = ({
  small,
  beat,
  coins,
  bad,
  log,
}: {
  small: boolean;
  beat: number;
  coins: number;
  bad?: boolean;
  log?: boolean;
}) => (
  <div className={`flex items-center ${small ? "justify-center gap-4" : "flex-col gap-5"}`}>
    <span
      className={`relative grid place-items-center rounded-lg border-2 transition-all duration-500 ${small ? "size-16" : "size-24 sm:size-28"} ${beat === 4 ? "translate-y-2 rotate-12 border-[#ff7a70] bg-[#3a1512] text-[#ff9c94]" : "border-birch/50 bg-pine text-birch"}`}
    >
      <Server className={small ? "size-8" : "size-11"} />
      {log && beat >= 2 && (
        <span className="absolute -right-3 -bottom-3 rounded-sm bg-birch px-1.5 font-mono text-xs text-pine">
          log
        </span>
      )}
    </span>
    <span className={`flex h-9 gap-2 ${small ? "w-20 max-sm:w-9 max-sm:gap-0 max-sm:-space-x-6" : ""}`}>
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
