import { ArrowRight, CircleCheck, FlaskConical, Plus, ReceiptText } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Checklist } from "../components/Checklist";
import { CrashShow } from "../components/CrashShow";
import { Demo } from "../components/Demo";
import { JobDialog } from "../components/JobDialog";
import { JobRows } from "../components/JobTable";
import { Slide } from "../components/Slide";
import { Tilt } from "../components/Tilt";
import { WeekChart } from "../components/WeekChart";
import { Counter } from "../components/Counter";
import { Button, Empty, ErrorText, Ledger, RowsSkeleton, Skeleton, Th } from "../components/ui";
import type { Job, Overview } from "../lib/api";
import { ownCrash } from "../lib/crash";
import { lastDays, startOfDay, whole } from "../lib/format";
import { useCan, useGet, useMe, useStatus } from "../lib/hooks";
import { GROUPS } from "../lib/plain";

const NUMBERS = [
  { name: "Done", ids: ["done"], note: "Each one happened once", empty: "Nothing yet" },
  { name: "Waiting", ids: ["waiting", "processing"], note: "Lognity is on it", empty: "Nothing is waiting" },
  {
    name: "Needs attention",
    ids: ["attention"],
    note: "Open them to see what to do",
    empty: "Nothing needs you",
  },
];

const statesOf = (ids: string[]) => GROUPS.filter((g) => ids.includes(g.id)).flatMap((g) => g.states);

export function Home() {
  const canSend = useCan("operator");
  const [adding, setAdding] = useState(false);
  const { demoMode, business } = useMe();
  const week = lastDays(7);
  const { data, error } = useGet<Overview>(
    `/overview?days=${[...week.map((d) => startOfDay(d)), startOfDay(week[6]!, 1)].join(",")}`,
  );
  // The numbers leave tests out, so the lists that they open do too.
  const real = data && !data.only_tests ? "&tests=hide" : "";
  const hasWork = !!data && !data.only_tests;
  if (error && !data) return <ErrorText>{error.message}</ErrorText>;
  return (
    <div className="space-y-8">
      {demoMode && <Crash />}
      <section>
        <div className="flex items-end justify-between gap-4 pb-4">
          <div className="min-w-0">
            <h1 className="text-3xl font-semibold tracking-[-0.015em] sm:text-4xl">{business!.name}</h1>
            <p className="mt-1 text-soft">
              {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
            </p>
          </div>
          <Button
            tone="primary"
            icon={Plus}
            className="shrink-0"
            disabled={!canSend}
            title={canSend ? undefined : "Needs the operator role"}
            onClick={() => setAdding(true)}
          >
            New job
          </Button>
        </div>
        <ul className="grid grid-cols-3 gap-2 sm:gap-4">
          {NUMBERS.map((n) => {
            const states = statesOf(n.ids);
            const count = states.reduce((sum, s) => sum + (data?.counts[s] ?? 0), 0);
            const red = n.name === "Needs attention" && count > 0;
            return (
              <li key={n.name}>
                <Tilt className="h-full">
                  <Link
                    to={`/app/jobs?state=${states.join(",")}${real}`}
                    className={`group flex h-full flex-col rounded-lg border bg-card p-3 shadow-card transition-[border-color,box-shadow] duration-300 hover:shadow-lift sm:p-6 ${red ? "border-bad/50 hover:border-bad" : "border-line hover:border-accent"}`}
                  >
                    <span className="flex justify-between gap-2 text-sm font-medium sm:text-base">
                      {n.name}
                      <ArrowRight
                        className="mt-1 size-4 shrink-0 -translate-x-2 text-accent-ink opacity-0 transition duration-300 group-hover:translate-x-0 group-hover:opacity-100 max-sm:hidden"
                        aria-hidden
                      />
                    </span>
                    <span
                      className={`display mt-auto pt-2 text-4xl font-semibold tracking-[-0.03em] tabular-nums sm:text-6xl ${red ? "text-bad-ink" : ""}`}
                    >
                      {data ? <Counter value={count} /> : <Skeleton className="h-10 w-12" />}
                    </span>
                    <span className="mt-2 text-sm text-soft max-sm:hidden">
                      {!data ? "Counting" : count ? n.note : n.empty}
                    </span>
                  </Link>
                </Tilt>
              </li>
            );
          })}
        </ul>
        {data && data.tests > 0 && (
          <p className="mt-2 text-sm text-muted">
            {data.only_tests ? (
              "These are tests and sample data. They are left out as soon as your first real job arrives."
            ) : (
              <>
                Without {whole(data.tests)} test{data.tests === 1 ? "" : "s"}.{" "}
                <Link to="/app/jobs" className="underline">
                  Show all jobs
                </Link>
              </>
            )}
          </p>
        )}
      </section>
      {demoMode && data && !hasWork && <Demo folded={false} />}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <Latest data={data} real={real} />
        <div className="space-y-6">
          {data ? (
            <WeekChart more={real} days={week.map((day, i) => ({ day, jobs: data.days[i] ?? 0 }))} />
          ) : (
            <Skeleton className="h-56" />
          )}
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
  "Needs attention": [
    "Nothing needs you",
    "A job that could not be finished would wait here, with the next step.",
  ],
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
  const [title, help] = EMPTY[tab] ?? [
    "No jobs yet",
    demoMode ? "Send a test refund, and it appears here." : "Press New job, or connect your app.",
  ];
  return (
    <section
      aria-labelledby="latest"
      className="min-w-0 rounded-lg border border-line bg-card p-4 shadow-card sm:p-6"
    >
      <div className="flex items-baseline justify-between gap-4 pb-2">
        <h2 id="latest" className="text-2xl font-semibold">
          Latest jobs
        </h2>
        <Link
          to={`/app/jobs${filter}`}
          className="group flex items-center gap-1 text-sm font-medium text-accent-ink hover:underline"
        >
          See all{" "}
          <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </div>
      <div role="group" aria-label="Show" className="relative flex overflow-x-auto">
        {["All", ...NUMBERS.map((n) => n.name).reverse()].map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
            className={`px-3 py-2 text-sm font-medium whitespace-nowrap -outline-offset-2 transition-colors ${tab === name ? "text-ink" : "text-soft hover:text-ink"}`}
          >
            {name}
          </button>
        ))}
        <Slide className="bottom-0 h-0.5 bg-accent" />
      </div>
      {/* Keeps its height, so the page below does not jump when a tab is short. */}
      <div key={tab} className="anim-fade min-h-72">
        {filter && list.error ? (
          <ErrorText>{list.error.message}</ErrorText>
        ) : !jobs ? (
          <RowsSkeleton rows={4} />
        ) : jobs.length === 0 ? (
          <div>
            <Empty icon={tab === "Needs attention" ? CircleCheck : ReceiptText} title={title}>
              {help}
              {tab === "All" && (
                <>
                  {" "}
                  <Link to="/shop" className="underline">
                    See what Lognity does in a shop
                  </Link>
                </>
              )}
            </Empty>
          </div>
        ) : (
          <Ledger>
            <thead>
              <tr>
                <Th className="max-sm:hidden">Date</Th>
                <Th className="max-sm:hidden">Time</Th>
                <Th className="max-sm:pl-0!">Order</Th>
                <Th>Status</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <JobRows jobs={jobs} />
          </Ledger>
        )}
      </div>
    </section>
  );
}

// The engine of this server really stops here, for every business on it.
function Crash() {
  const canRun = useCan("operator");
  const status = useStatus();
  const off = !canRun
    ? "Your account can look but not send refunds. Ask an admin for the operator role."
    : status?.paused
      ? "Lognity is paused. The owner of this server can resume it in Settings."
      : "";
  return (
    <section
      data-tour="crash"
      aria-labelledby="crash"
      className="relative overflow-hidden rounded-lg bg-pine p-4 text-birch sm:p-7"
    >
      <div
        aria-hidden
        className="absolute inset-0 bg-[radial-gradient(60%_55%_at_50%_38%,#1d6149,transparent_75%)]"
      />
      <div className="relative flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="crash" className="text-2xl font-semibold sm:text-3xl">
          Kill the server. It still pays once.
        </h2>
        <Link
          to="/app/lab"
          className="group inline-flex items-center gap-1.5 text-sm font-medium outline-offset-4 hover:underline focus-visible:outline-birch"
        >
          <FlaskConical className="size-4" aria-hidden />
          Nine exact moments, in the Crash Laboratory
        </Link>
      </div>
      <CrashShow compact source={ownCrash} off={off} />
    </section>
  );
}
