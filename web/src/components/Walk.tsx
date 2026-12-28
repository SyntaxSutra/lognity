// The front page's walk-through: one refund, four ways it can go. A drawing that
// runs in the browser; the dashboard's demo does the same with the real engine.
import {
  ArrowRight,
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  MousePointerClick,
  NotebookPen,
  Pause,
  Play,
  PlugZap,
  RotateCcw,
  Search,
  Send,
  Store,
  Undo2,
  Unplug,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Route } from "./Route";
import { Button } from "./ui";

// `got` is what Asha has by then. `plain` is the same for code that just tries again.
type Step = {
  at: 0 | 1 | 2;
  icon: LucideIcon;
  text: string;
  log?: string;
  bad?: boolean;
  got: number;
  plain: number;
};
const ASK: Step = { at: 0, icon: Store, text: "Your shop asks for a refund of ₹499", got: 0, plain: 0 };
const WRITE: Step = {
  at: 1,
  icon: NotebookPen,
  text: "Lognity writes it down before it does anything else",
  log: "CREATED",
  got: 0,
  plain: 0,
};
const PAY: Step = {
  at: 2,
  icon: Send,
  text: "The bank is asked to pay, and pays",
  log: "RUNNING",
  got: 499,
  plain: 499,
};
const CHECK: Step = {
  at: 2,
  icon: Search,
  text: "It asks the bank first: did you pay this one?",
  log: "RECONCILING",
  got: 499,
  plain: 998,
};
const end = (text: string, plain = 998): Step => ({ at: 2, icon: Check, text, log: "DONE", got: 499, plain });

const STORIES: { name: string; short: string; icon: LucideIcon; steps: Step[] }[] = [
  {
    name: "All goes well",
    short: "The easy way",
    icon: CircleCheck,
    steps: [ASK, WRITE, PAY, end("The bank's answer is written down. Finished", 499)],
  },
  {
    name: "Double click",
    short: "The same request, twice",
    icon: MousePointerClick,
    steps: [
      ASK,
      WRITE,
      PAY,
      {
        at: 0,
        icon: MousePointerClick,
        text: "Somebody clicks again, and the same request arrives twice",
        got: 499,
        plain: 499,
      },
      { at: 1, icon: Search, text: "Lognity knows its name and makes nothing new", got: 499, plain: 998 },
      end("Two clicks, one refund"),
    ],
  },
  {
    name: "The server dies",
    short: "Right after the bank paid",
    icon: PlugZap,
    steps: [
      ASK,
      WRITE,
      PAY,
      {
        at: 1,
        icon: PlugZap,
        text: "The server loses power before it hears the answer",
        bad: true,
        got: 499,
        plain: 499,
      },
      {
        at: 1,
        icon: Undo2,
        text: "It is back, and reads: this one has no ending",
        log: "RECOVERED",
        got: 499,
        plain: 499,
      },
      CHECK,
      end("The bank did. Nothing is sent again"),
    ],
  },
  {
    name: "The answer gets lost",
    short: "Paid, but nobody hears it",
    icon: Unplug,
    steps: [
      ASK,
      WRITE,
      PAY,
      {
        at: 2,
        icon: Ban,
        text: "The connection drops, and the answer never arrives",
        log: "UNKNOWN",
        bad: true,
        got: 499,
        plain: 499,
      },
      CHECK,
      end("The bank did. Nothing is sent again"),
    ],
  },
];
const PACE_MS = 1900; // time to read a step

export function Walk() {
  const [story, setStory] = useState(0);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { steps } = STORIES[story]!;
  const now = steps[at]!;
  const last = at === steps.length - 1;
  const next = STORIES[story + 1];

  const go = (to: number, play = false) => {
    setTouched(true);
    setAt(to);
    setPlaying(play);
  };
  const choose = (i: number) => {
    setStory(i);
    go(0, true);
  };
  // Starts by itself the first time somebody sees it, unless they asked for less motion.
  useEffect(() => {
    if (touched || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setPlaying(true);
        seen.disconnect();
      },
      { threshold: 0.4 },
    );
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, [touched]);
  useEffect(() => {
    if (!playing) return;
    if (last) return setPlaying(false);
    const timer = setTimeout(() => setAt(at + 1), PACE_MS);
    return () => clearTimeout(timer);
  }, [playing, at, last]);

  let line = 0; // the log's own numbers
  return (
    <div ref={box} className="overflow-hidden rounded-lg border border-line bg-card shadow-card">
      <div
        role="group"
        aria-label="What goes wrong?"
        className="grid grid-cols-2 border-b border-line lg:grid-cols-4"
      >
        {STORIES.map((s, i) => (
          <button
            key={s.name}
            type="button"
            aria-pressed={i === story}
            onClick={() => choose(i)}
            className={`flex items-start gap-3 border-line p-4 text-left transition-colors sm:px-6 odd:border-r max-lg:nth-[-n+2]:border-b lg:not-last:border-r ${i === story ? "bg-accent-fill text-white" : "hover:bg-raised"}`}
          >
            <s.icon className="mt-0.5 size-5 shrink-0" aria-hidden />
            <span>
              <span className="block font-semibold">{s.name}</span>
              <span className={`block text-sm ${i === story ? "" : "text-soft"}`}>{s.short}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex flex-col justify-between gap-8 border-line bg-raised/40 p-5 sm:p-8 max-lg:border-b lg:border-r">
          <Route
            at={now.at}
            bad={!!now.bad}
            done={last}
            notes={[
              <Place key="0" on={now.at === 0}>
                Your shop
              </Place>,
              <Place key="1" on={now.at === 1}>
                Lognity
              </Place>,
              <Place key="2" on={now.at === 2}>
                The bank
              </Place>,
            ]}
          />
          <p
            key={`${story}-${at}`}
            aria-hidden
            className="anim-rise -my-2 min-h-12 text-center font-semibold lg:hidden"
          >
            {now.text}
          </p>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-line bg-line">
            <Money
              label="Asha gets, with Lognity"
              amount={now.got}
              note={last ? "Paid once" : now.got ? "On its way to her" : "Nothing yet"}
              good={last}
            />
            <Money
              label="With code that just tries again"
              amount={now.plain}
              note={
                now.plain > 499
                  ? "Paid twice"
                  : last
                    ? "Paid once"
                    : now.plain
                      ? "On its way to her"
                      : "Nothing yet"
              }
              bad={now.plain > 499}
            />
          </dl>
        </div>

        <div className="flex flex-col p-5 sm:p-8">
          <ol className="lg:min-h-[23rem]">
            {steps.map((s, i) => {
              const number = s.log ? ++line : 0;
              const [here, past] = [i === at, i < at];
              return (
                <li key={`${story}-${i}`}>
                  <button
                    type="button"
                    aria-current={here ? "step" : undefined}
                    onClick={() => go(i)}
                    className={`relative flex w-full items-start gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-raised ${here ? "bg-raised" : ""}`}
                  >
                    {i < steps.length - 1 && (
                      <span
                        aria-hidden
                        className={`absolute top-9 -bottom-2 left-[1.3rem] w-0.5 origin-top transition-[background-color] duration-500 ${past ? "bg-ok" : "bg-line"}`}
                      />
                    )}
                    <span
                      className={`relative grid size-7 shrink-0 place-items-center rounded-full border transition-colors duration-300 ${here || past ? (s.bad ? "border-bad bg-bad text-white dark:text-bg" : "border-accent-fill bg-accent-fill text-white") : "border-line bg-card text-muted"} ${here ? "anim-pop" : ""}`}
                    >
                      <s.icon className="size-4" aria-hidden />
                    </span>
                    <span
                      className={`flex-1 pt-0.5 transition-colors ${here ? "font-semibold" : past ? "" : "text-muted"}`}
                    >
                      {s.text}
                      {s.log && (
                        <span
                          className={`mt-0.5 block font-mono text-xs font-normal transition-opacity duration-500 ${here || past ? "text-soft" : "invisible opacity-0"}`}
                        >
                          log line {number}: {s.log}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p
            className="sr-only"
            aria-live={touched ? "polite" : "off"}
          >{`Step ${at + 1} of ${steps.length}: ${now.text}`}</p>
          <div className="flex flex-wrap items-center gap-2 border-line max-lg:order-first max-lg:mb-4 max-lg:border-b max-lg:pb-5 lg:mt-6 lg:border-t lg:pt-5">
            {last ? (
              <Button icon={RotateCcw} className="h-11" onClick={() => go(0, true)}>
                Again
              </Button>
            ) : (
              <Button icon={playing ? Pause : Play} className="h-11 w-24" onClick={() => go(at, !playing)}>
                {playing ? "Pause" : "Play"}
              </Button>
            )}
            <Button
              aria-label="One step back"
              className="h-11 w-11 px-0"
              disabled={at === 0}
              onClick={() => go(at - 1)}
            >
              <ChevronLeft className="size-5" aria-hidden />
            </Button>
            <Button
              aria-label="One step on"
              className="h-11 w-11 px-0"
              disabled={last}
              onClick={() => go(at + 1)}
            >
              <ChevronRight className="size-5" aria-hidden />
            </Button>
            {last && next && (
              <Button tone="primary" className="anim-rise ml-auto h-11" onClick={() => choose(story + 1)}>
                {next.name} <ArrowRight className="size-4" aria-hidden />
              </Button>
            )}
          </div>
        </div>
      </div>
      <p className="border-t border-line px-5 py-3 text-sm text-muted sm:px-8">
        A drawing that runs in your browser. No money moves.
      </p>
    </div>
  );
}

const Place = ({ on, children }: { on: boolean; children: string }) => (
  <span className={on ? "font-semibold" : "text-soft"}>{children}</span>
);
const Money = ({
  label,
  amount,
  note,
  good,
  bad,
}: {
  label: string;
  amount: number;
  note: string;
  good?: boolean;
  bad?: boolean;
}) => (
  <div className={`p-4 transition-colors duration-500 sm:p-5 bg-card`}>
    <dt className="min-h-10 text-sm text-soft">{label}</dt>
    <dd>
      <span
        key={amount}
        className={`display block text-4xl font-bold tracking-tight tabular-nums sm:text-5xl ${amount ? "anim-pop" : ""} ${bad ? "text-bad-ink" : good ? "text-ok-ink" : ""}`}
      >
        ₹{amount}
      </span>
      <span
        className={`mt-1 block text-sm font-medium ${bad ? "text-bad-ink" : good ? "text-ok-ink" : "text-soft"}`}
      >
        {note}
      </span>
    </dd>
  </div>
);
