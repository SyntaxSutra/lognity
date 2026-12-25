import { ArrowRight, ReceiptText } from "lucide-react";
import { Link } from "react-router";
import { Checklist } from "../components/Checklist";
import { Demo } from "../components/Demo";
import { JobRows } from "../components/JobTable";
import { WeekChart } from "../components/WeekChart";
import { Counter, Empty, ErrorText, Ledger, RowsSkeleton, Skeleton, Th } from "../components/ui";
import type { Overview } from "../lib/api";
import { lastDays, startOfDay } from "../lib/format";
import { useGet, useMe } from "../lib/hooks";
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
                <Link to={`/app/jobs?state=${states.join(",")}`} className="flex h-full flex-col px-3 py-4 group-first:pl-0 hover:bg-raised/50 sm:px-6">
                  <span className="text-sm font-medium sm:text-base">{n.name}</span>
                  <span className={`display mt-auto pt-2 text-4xl font-medium tabular-nums sm:text-5xl ${red ? "text-bad-ink" : ""}`}>{data ? <Counter value={count} /> : <Skeleton className="h-10 w-12" />}</span>
                  <span className="mt-2 text-sm text-soft max-sm:hidden">{!data ? "Counting" : count ? n.note : n.empty}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
      {demoMode && <Demo />}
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
          {data ? <WeekChart days={week.map((day, i) => ({ day, jobs: data.days[i] ?? 0 }))} /> : <Skeleton className="h-56" />}
          <Checklist />
        </div>
      </div>
    </div>
  );
}
