import { ArrowRight, ReceiptText } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { Checklist } from "../components/Checklist";
import { Demo } from "../components/Demo";
import { Log3D, type LogHandle } from "../components/Log3D";
import { JobRows } from "../components/JobTable";
import { WeekChart } from "../components/WeekChart";
import { Counter, Empty, ErrorText, Ledger, RowsSkeleton, Skeleton, Th } from "../components/ui";
import type { Overview } from "../lib/api";
import { lastDays, startOfDay, whole } from "../lib/format";
import { useGet, useMe, useStatus } from "../lib/hooks";
import { GROUPS } from "../lib/plain";

const NUMBERS = [
  { name: "Done", ids: ["done"], note: "Each one happened once", empty: "Nothing yet" },
  { name: "Waiting", ids: ["waiting", "processing"], note: "Lognity is on it", empty: "Nothing is waiting" },
  { name: "Needs attention", ids: ["attention"], note: "Open them to see what to do", empty: "Nothing needs you" },
];

export function Home() {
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
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 pb-4">
          <h1 className="text-3xl font-semibold tracking-[-0.015em] sm:text-4xl">{business!.name}</h1>
          <p className="text-soft">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        <ul className="double-rule grid grid-cols-3 divide-x divide-line border-b border-line">
          {NUMBERS.map((n) => {
            const states = GROUPS.filter((g) => n.ids.includes(g.id)).flatMap((g) => g.states);
            const count = states.reduce((sum, s) => sum + (data?.counts[s] ?? 0), 0);
            const red = n.name === "Needs attention" && count > 0;
            return (
              <li key={n.name} className="group">
                <Link to={`/app/jobs?state=${states.join(",")}${real}`} className="relative flex h-full flex-col px-3 py-4 transition-colors group-first:pl-0 after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:origin-left after:scale-x-0 after:bg-accent after:transition-transform after:duration-300 hover:bg-raised/50 hover:after:scale-x-100 sm:px-6">
                  <span className="text-sm font-medium sm:text-base">{n.name}</span>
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
        <section>
          <div className="flex items-baseline justify-between gap-4 pb-3">
            <h2 className="text-2xl font-semibold">Latest jobs</h2>
            <Link to="/app/jobs" className="flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline">See all <ArrowRight className="size-4" aria-hidden /></Link>
          </div>
          {!data ? <RowsSkeleton rows={4} /> : data.recent.length === 0 ? (
            <div className="border-t-2 border-b border-ink border-b-line"><Empty icon={ReceiptText} title="No jobs yet">{demoMode ? "Send a test refund above, and it appears here." : "Open Jobs and press New job, or connect your app."}</Empty></div>
          ) : (
            <Ledger>
              <thead><tr><Th className="max-sm:hidden">Date</Th><Th className="max-sm:hidden">Time</Th><Th className="max-sm:pl-0!">Order</Th><Th>Status</Th><Th className="text-right">Amount</Th></tr></thead>
              <JobRows jobs={data.recent} />
            </Ledger>
          )}
        </section>
        <div className="space-y-10">
          {data ? <WeekChart more={real} days={week.map((day, i) => ({ day, jobs: data.days[i] ?? 0 }))} /> : <Skeleton className="h-56" />}
          {demoMode && <LabLink done={data?.counts.DONE} />}
          <Checklist />
        </div>
      </div>
      {demoMode && hasWork && <Demo folded />}
    </div>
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
