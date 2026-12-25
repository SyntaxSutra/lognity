import { Ban, Check, CircleCheck, CircleX, FlaskConical, Landmark, MousePointerClick, NotebookPen, PlugZap, Play, Search, Store, Unplug, Undo2, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { Link } from "react-router";
import { api, type LabRun } from "../lib/api";
import { duration } from "../lib/format";
import { useAction, useCan, useGet, useOpenJob, useStatus } from "../lib/hooks";
import { demoResult } from "../lib/plain";
import type { Route3d, RouteState } from "../lib/route3d";
import { Button, Confirm } from "./ui";

const TESTS: { id: string; title: string; note: string; icon: LucideIcon }[] = [
  { id: "double_click", title: "Double click", note: "Ask for the same refund twice", icon: MousePointerClick },
  { id: "after_payment", title: "Kill server", note: "Right after the money is sent", icon: PlugZap },
  { id: "lost_reply", title: "Payment reply lost", note: "Paid, but nobody hears it", icon: Unplug },
];
// The props come from the dialog that asks first.
const TestButton = ({ test: t, ...props }: { test: (typeof TESTS)[number] } & ComponentProps<"button">) => (
  <button type="button" {...props} className="flex w-full items-center gap-3 px-1 py-3 text-left transition-colors hover:bg-raised/60 disabled:cursor-not-allowed disabled:opacity-50">
    <t.icon className="size-5 shrink-0 text-muted" aria-hidden />
    <span><span className="block font-medium">{t.title}</span><span className="block text-sm text-soft">{t.note}</span></span>
  </button>
);
type Code = LabRun["steps"][number]["code"];
// What each step means, and which of the three places it happens in.
const STEPS: Record<Code, { text: string; icon: LucideIcon; at: 0 | 1 | 2; bad?: boolean }> = {
  sent: { text: "Your shop asks for a refund of ₹499", icon: Store, at: 0 },
  saved: { text: "Lognity writes it down before it does anything else", icon: NotebookPen, at: 1 },
  no_answer: { text: "Your shop gets no answer", icon: Ban, at: 0, bad: true },
  crash: { text: "The server stops, right after the money was sent", icon: PlugZap, at: 1, bad: true },
  recovered: { text: "The server is back and reads what it had written down", icon: Undo2, at: 1 },
  again: { text: "The same request arrives again. Lognity knows it and makes nothing new", icon: MousePointerClick, at: 1 },
  trouble: { text: "The money is sent, but the reply gets lost", icon: Unplug, at: 2, bad: true },
  checked: { text: "Lognity asks the simulator if it already paid", icon: Search, at: 2 },
  result: { text: "The customer has the money", icon: Check, at: 2 },
};
const PACE_MS = 1100; // the real thing is too fast to follow

// Once there is real work on Home, the demo waits behind one line.
export function Demo({ folded }: { folded: boolean }) {
  const [open, setOpen] = useState(!folded);
  if (open) return <Stage />;
  return (
    <section data-tour="demo" aria-labelledby="demo" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-y border-line py-4">
      <div><h2 id="demo" className="text-xl font-semibold">Try a refund</h2><p className="text-soft">With play money. Kill the server in the middle, and see that it is paid once.</p></div>
      <Button icon={Play} aria-expanded={false} onClick={() => setOpen(true)}>Open the demo</Button>
    </section>
  );
}

function Stage() {
  const canRun = useCan("operator");
  const status = useStatus();
  const [, openJob] = useOpenJob();
  const [mine, setMine] = useState(0); // the start time of the run that this page started
  const [shown, setShown] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  const latest = useGet<{ run: LabRun | null }>("/lab").data?.run;
  const run = latest && latest.startedAt === mine ? latest : null;
  const start = useAction(async (scenario: string) => {
    const { run } = await api<{ run: LabRun }>("/lab", { method: "POST", body: { scenario } });
    setShown(1);
    setMine(run.startedAt);
    // On a phone the steps are below the buttons.
    if (window.innerWidth < 1024) panel.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  });
  const more = !!run && shown < run.steps.length;
  useEffect(() => {
    if (!more) return;
    const timer = setTimeout(() => setShown((n) => n + 1), PACE_MS);
    return () => clearTimeout(timer);
  }, [more, shown]);

  const ended = !!run && run.finished && !more;
  const busy = start.isPending || (mine > 0 && !ended);
  const off = !canRun || busy || !status?.engine.up || status.paused;
  const steps = run?.steps.slice(0, shown) ?? [];
  const now = steps.at(-1);
  const why = !canRun ? "Your account can look but not send refunds. Ask an admin for the operator role." : status?.paused ? "Lognity is paused. The owner of this server can resume it in Settings." : "";

  return (
    <section data-tour="demo" aria-labelledby="demo" className="overflow-hidden rounded-md border border-t-2 border-line border-t-ink bg-card">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="p-5 sm:p-7">
          <h2 id="demo" className="text-2xl font-semibold">Try a refund</h2>
          <p className="mt-1 text-soft">This is play money. Click once and watch each step.</p>
          <Button tone="primary" icon={Play} className="mt-4 h-11 w-full text-base sm:w-auto sm:px-6" disabled={off} onClick={() => start.mutate("plain")}>Send a test refund</Button>
          <h3 className="mt-7 font-semibold">Now try to break it</h3>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {TESTS.map((t) => (
              <li key={t.id}>
                {t.id === "after_payment" ? (
                  <Confirm title="Kill the server now?" action="Kill it" danger onConfirm={() => start.mutate(t.id)} trigger={<TestButton test={t} disabled={off} />}>
                    The engine really stops, for every business on this server, and comes back by itself within seconds. Jobs that are half-way are checked before they go on.
                  </Confirm>
                ) : <TestButton test={t} disabled={off} onClick={() => start.mutate(t.id)} />}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm"><Link to="/app/lab" className="inline-flex items-center gap-1.5 font-medium text-accent-ink hover:underline"><FlaskConical className="size-4" aria-hidden /> Nine exact moments to fail, in the Crash Laboratory</Link></p>
          {why && <p className="mt-3 text-sm text-warn-ink">{why}</p>}
        </div>

        <div ref={panel} className="scroll-mt-16 border-t border-line bg-raised/40 p-5 sm:p-7 lg:border-t-0 lg:border-l">
          <Route at={now ? STEPS[now.code].at : null} bad={!!now && (!!STEPS[now.code].bad || (ended && !run!.passed))} done={ended && !!run!.passed} />
          <ol aria-live="polite" className="mt-6 space-y-3">
            {steps.map((s, i) => {
              const failed = s.code === "result" && !run!.passed;
              const { text, icon: Icon, bad } = failed ? { text: "The demo stopped", icon: CircleX, bad: true } : STEPS[s.code];
              return (
                <li key={i} className="anim-rise flex items-start gap-3">
                  <span className={`grid size-7 shrink-0 place-items-center rounded-full ${bad ? "bg-bad/15 text-bad-ink" : "bg-ok/15 text-ok-ink"}`}><Icon className="size-4" aria-hidden /></span>
                  <span className="pt-0.5">{text}</span>
                </li>
              );
            })}
          </ol>
          {!mine && <p className="mt-6 text-center text-soft">The steps appear here.</p>}
          {busy && !more && <p className="mt-4 animate-pulse text-sm text-soft">{now?.code === "crash" ? "Waiting for the server to come back" : "Working on it"}</p>}
          {ended && (
            <div role="status" className={`anim-rise mt-6 rounded-md border p-4 ${run.passed ? "border-ok/50 bg-ok/10" : "border-bad/50 bg-bad/10"}`}>
              <h3 className={`flex items-center gap-2 font-semibold ${run.passed ? "text-ok-ink" : "text-bad-ink"}`}>{run.passed ? <CircleCheck className="size-5" aria-hidden /> : <CircleX className="size-5" aria-hidden />} What happened?</h3>
              <p className="mt-1.5">{demoResult(run)}</p>
              <p className="mt-2 text-sm text-soft">It really took {duration(run.steps.at(-1)!.at - run.startedAt)}. We showed it slower.</p>
              {run.jobId && <Button className="mt-3" onClick={() => openJob(run.jobId)}>Open this refund</Button>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

const PLACES: [string, LucideIcon][] = [["Your shop", Store], ["Lognity", NotebookPen], ["Simulator", Landmark]];
// The way of the refund in 3D, or with flat icons until that is loaded and where it cannot run.
function Route({ at, bad, done }: RouteState) {
  const host = useRef<HTMLDivElement>(null);
  const route = useRef<Route3d | null>(null);
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    let gone = false;
    const close = () => {
      route.current?.dispose();
      route.current = null;
    };
    import("../lib/route3d")
      .then(({ openRoute }) => {
        if (gone) return;
        route.current = openRoute(host.current!, () => {
          close();
          setSolid(false);
        });
        setSolid(true);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
      close();
    };
  }, []);
  useEffect(() => route.current?.show({ at, bad, done }), [at, bad, done, solid]);
  return (
    <div className="relative" aria-hidden data-3d={solid ? "ready" : "flat"}>
      <div ref={host} className={`relative h-44 sm:h-52 ${solid ? "anim-fade" : "-mb-44 opacity-0 sm:-mb-52"}`} />
      <div className="relative grid grid-cols-3">
        {!solid && <span className="absolute top-6 right-[16.7%] left-[16.7%] h-0.5 bg-line" />}
        {!solid && <span className={`absolute top-6 left-[16.7%] h-0.5 transition-[width] duration-700 ${bad ? "bg-bad" : "bg-ok"}`} style={{ width: `${(done ? 2 : (at ?? 0)) * 33.3}%` }} />}
        {PLACES.map(([name, Icon], i) => {
          const on = done || i === at;
          return (
            <span key={name} className="relative flex flex-col items-center gap-2 text-center text-sm">
              {!solid && <span className={`grid size-12 place-items-center rounded-full border-2 bg-card transition-all duration-500 ${on ? (bad ? "scale-110 border-bad text-bad-ink" : "scale-110 border-ok text-ok-ink") : "border-line text-muted"}`}><Icon className="size-5" /></span>}
              <span className={on ? "font-semibold" : "text-soft"}>{name}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
