import { ArrowRight, CircleCheck, Plus, ReceiptText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Checklist } from "../components/Checklist";
import { Demo } from "../components/Demo";
import { Log3D, type LogHandle } from "../components/Log3D";
import { JobDialog } from "../components/JobDialog";
import { JobRows } from "../components/JobTable";
import { Slide } from "../components/Slide";
import { WeekChart } from "../components/WeekChart";
import { Button, Counter, Empty, ErrorText, Ledger, RowsSkeleton, Skeleton, Th } from "../components/ui";
import type { Job, Overview } from "../lib/api";
import { lastDays, startOfDay, whole } from "../lib/format";
import { useCan, useGet, useMe, useStatus } from "../lib/hooks";
import { GROUPS } from "../lib/plain";

const NUMBERS = [
  { name: "Done", ids: ["done"], note: "Each one happened once", empty: "Nothing yet" },
  { name: "Waiting", ids: ["waiting", "processing"], note: "Lognity is on it", empty: "Nothing is waiting" },
  { name: "Needs attention", ids: ["attention"], note: "Open them to see what to do", empty: "Nothing needs you" },
];

const statesOf = (ids: string[]) => GROUPS.filter((g) => ids.includes(g.id)).flatMap((g) => g.states);

export function Home() {
  const canSend = useCan("operator");
  const [adding, setAdding] = useState(false);
  const { demoMode, business } = useMe();
  const week = lastDays(7);
  const { data, error } = useGet<Overview>(`/overview?days=${[...week.map((d) => startOfDay(d)), startOfDay(week[6]!, 1)].join(",")}`);
  // The numbers leave tests out, so the lists that they open do too.
  const real = data && !data.only_tests ? "&tests=hide" : "";
  const hasWork = !!data && !data.only_tests;
  if (error && !data) return <ErrorText>{error.message}</ErrorText>;
  return (
    <div className="space-y-10">
      <section>
        <div className="flex items-end justify-between gap-4 pb-4">
          <div className="min-w-0">
            <h1 className="text-3xl font-semibold tracking-[-0.015em] sm:text-4xl">{business!.name}</h1>
            <p className="mt-1 text-soft">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
          </div>
          <Button tone="primary" icon={Plus} className="shrink-0" disabled={!canSend} title={canSend ? undefined : "Needs the operator role"} onClick={() => setAdding(true)}>New job</Button>
        </div>
        <ul className="double-rule grid grid-cols-3 divide-x divide-line border-b border-line">
          {NUMBERS.map((n) => {
            const states = statesOf(n.ids);
            const count = states.reduce((sum, s) => sum + (data?.counts[s] ?? 0), 0);
            const red = n.name === "Needs attention" && count > 0;
            return (
              <li key={n.name} className="group">
                <Link to={`/app/jobs?state=${states.join(",")}${real}`} className="relative flex h-full flex-col px-3 py-4 transition-colors group-first:pl-0 after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:origin-left after:scale-x-0 after:bg-accent after:transition-transform after:duration-300 hover:bg-raised/50 hover:after:scale-x-100 sm:px-6">
                  <span className="flex justify-between gap-2 text-sm font-medium sm:text-base">{n.name}<ArrowRight className="mt-1 size-4 shrink-0 -translate-x-2 text-accent-ink opacity-0 transition duration-300 group-hover:translate-x-0 group-hover:opacity-100 max-sm:hidden" aria-hidden /></span>
                  <span className={`display mt-auto pt-2 text-4xl font-medium tabular-nums sm:text-5xl ${red ? "text-bad-ink" : ""}`}>{data ? <Counter value={count} /> : <Skeleton className="h-10 w-12" />}</span>
                  <span className="mt-2 text-sm text-soft max-sm:hidden">{!data ? "Counting" : count ? n.note : n.empty}</span>
                </Link>
              </li>
            );
          })}
        </ul>
        {data && data.tests > 0 && (
          <p className="mt-2 text-sm text-muted">{data.only_tests ? "These are tests and sample data. They are left out as soon as your first real job arrives." : <>Without {whole(data.tests)} test{data.tests === 1 ? "" : "s"}. <Link to="/app/jobs" className="underline">Show all jobs</Link></>}</p>
        )}
      </section>
      {demoMode && data && !hasWork && <Demo folded={false} />}
      <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <Latest data={data} real={real} />
        <div className="space-y-10">
          {data ? <WeekChart more={real} days={week.map((day, i) => ({ day, jobs: data.days[i] ?? 0 }))} /> : <Skeleton className="h-56" />}
          {demoMode && <LabLink done={data?.counts.DONE} />}
          <Checklist />
        </div>
      </div>
      {demoMode && hasWork && <Demo folded />}
      <JobDialog open={adding} onOpenChange={setAdding} />
    </div>
  );
}

const SHOWN = 6;
const EMPTY: Record<string, [string, string]> = {
  "Needs attention": ["Nothing needs you", "A job that could not be finished would wait here, with the next step."],
  Waiting: ["Nothing is waiting", "Most jobs take less than a second, so this is usually empty."],
  Done: ["Nothing done yet", "A finished job appears here."],
};
// The newest jobs. The tabs look at one kind of them without leaving the page.
function Latest({ data, real }: { data: Overview | undefined; real: string }) {
  const { demoMode } = useMe();
  const [tab, setTab] = useState("All");
  const picked = NUMBERS.find((n) => n.name === tab);
  const filter = picked ? `?state=${statesOf(picked.ids).join(",")}${real}` : "";
  const list = useGet<{ jobs: Job[] }>(filter ? `/jobs${filter}` : null);
  // The last answer may still belong to another tab.
  const jobs = filter ? (list.isPlaceholderData ? undefined : list.data?.jobs.slice(0, SHOWN)) : data?.recent;
  const [title, help] = EMPTY[tab] ?? ["No jobs yet", demoMode ? "Send a test refund, and it appears here." : "Press New job, or connect your app."];
  return (
    <section aria-labelledby="latest" className="min-w-0">
      <div className="flex items-baseline justify-between gap-4 pb-2">
        <h2 id="latest" className="text-2xl font-semibold">Latest jobs</h2>
        <Link to={`/app/jobs${filter}`} className="group flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline">See all <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden /></Link>
      </div>
      <div role="group" aria-label="Show" className="relative flex overflow-x-auto">
        {["All", ...NUMBERS.map((n) => n.name).reverse()].map((name) => (
          <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)} className={`px-3 py-2 text-sm font-medium whitespace-nowrap -outline-offset-2 transition-colors ${tab === name ? "text-ink" : "text-soft hover:text-ink"}`}>{name}</button>
        ))}
        <Slide className="bottom-0 h-0.5 bg-accent" />
      </div>
      {/* Keeps its height, so the page below does not jump when a tab is short. */}
      <div key={tab} className="anim-fade min-h-72">
        {filter && list.error ? <ErrorText>{list.error.message}</ErrorText> : !jobs ? <RowsSkeleton rows={4} /> : jobs.length === 0 ? (
          <div className="border-t-2 border-b border-ink border-b-line"><Empty icon={tab === "Needs attention" ? CircleCheck : ReceiptText} title={title}>{help}</Empty></div>
        ) : (
          <Ledger>
            <thead><tr><Th className="max-sm:hidden">Date</Th><Th className="max-sm:hidden">Time</Th><Th className="max-sm:pl-0!">Order</Th><Th>Status</Th><Th className="text-right">Amount</Th></tr></thead>
            <JobRows jobs={jobs} />
          </Ledger>
        )}
      </div>
    </section>
  );
}

// The log of this server, as a slice of a tree. It goes dark when the engine stops, reads
// itself again when it is back, and a wave runs through it when a job is done.
function LabLink({ done }: { done: number | undefined }) {
  const log = useRef<LogHandle>(null);
  const up = useStatus()?.engine.up;
  const before = useRef<{ up?: boolean; done?: number }>({});
  useEffect(() => {
    const old = before.current;
    if (up !== undefined && old.up !== undefined && up !== old.up) log.current?.mood(up ? "back" : "down");
    else if (done !== undefined && old.done !== undefined && done > old.done) log.current?.mood("good");
    before.current = { up: up ?? old.up, done: done ?? old.done };
  }, [up, done]);
  return (
    <section aria-labelledby="lab" className="overflow-hidden rounded-md bg-pine text-birch">
      <Log3D ref={log} className="relative h-48 bg-[radial-gradient(circle_at_50%_55%,#1b5a44,transparent_65%)]" flat="absolute top-1/2 left-1/2 w-56 -translate-1/2" />
      <div className="px-5 pb-5">
        <h2 id="lab" className="text-2xl font-semibold">Crash Laboratory</h2>
        <p className="mt-1 text-birch/85">Stop the engine at one of nine exact moments, and see that the money moved once.</p>
        <Link to="/app/lab" className="group mt-4 inline-flex h-10 items-center gap-2 rounded-md bg-birch px-4 text-sm font-semibold text-pine outline-offset-4 hover:bg-white focus-visible:outline-birch">Run an experiment <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden /></Link>
      </div>
    </section>
  );
}
