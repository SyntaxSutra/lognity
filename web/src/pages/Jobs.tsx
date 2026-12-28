import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { JobRows } from "../components/JobTable";
import { JobDialog } from "../components/JobDialog";
import { Button, Empty, ErrorText, inputClass, Ledger, PageTitle, RowsSkeleton, Th } from "../components/ui";
import type { Job } from "../lib/api";
import { startOfDay, whole } from "../lib/format";
import { currentParams, useCan, useGet } from "../lib/hooks";
import { GROUPS, KINDS, TYPES } from "../lib/plain";

const states = (ids: string[]) =>
  GROUPS.filter((g) => ids.includes(g.id))
    .flatMap((g) => g.states)
    .join(",");
const STATUSES = [
  ...GROUPS.map((g) => [g.states.join(","), g.label]),
  [states(["waiting", "processing"]), "Waiting or processing"],
];

// Keeps the letters itself. The address follows a moment later, and a box that
// waited for it would lose what somebody types quickly.
function Search({ value, onChange }: { value: string; onChange: (words: string) => void }) {
  const [words, setWords] = useState(value);
  // Changed from outside, such as by "Show all jobs". The address itself is always up to date.
  useEffect(() => setWords(currentParams().get("q") ?? ""), [value]);
  return (
    <input
      type="search"
      aria-label="Search jobs"
      placeholder="Order or payment ID"
      className={`${inputClass} sm:max-w-72`}
      value={words}
      onChange={(e) => {
        setWords(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
}

export function Jobs() {
  // The filters live in the address, so a filtered list can be shared.
  const [params, setParams] = useSearchParams();
  const get = (name: string, fallback = "") => params.get(name) ?? fallback;
  const set = (changes: Record<string, string>) =>
    setParams(
      () => {
        const p = currentParams();
        p.delete("page"); // any other change starts again at page 1
        for (const [k, v] of Object.entries(changes)) v ? p.set(k, v) : p.delete(k);
        return p;
      },
      { replace: true },
    );

  const canSend = useCan("operator");
  const [adding, setAdding] = useState(false);
  const filtered = ["q", "state", "type", "days", "from", "to", "tests"].some((k) => get(k));
  const sort = get("sort", "created_at");
  const dir = get("dir", "desc");
  const page = Number(get("page", "1"));
  // The address keeps the days as they were chosen. The server gets exact moments.
  const [choosing, setChoosing] = useState(false);
  const ownDates = choosing || !!get("from") || !!get("to");
  const [from, to] = [startOfDay(get("from")), startOfDay(get("to"), 1)];
  const wrongOrder = !!from && !!to && from >= to;
  const query = new URLSearchParams({
    q: get("q"),
    state: get("state"),
    type: get("type"),
    days: get("days", "0"),
    sort,
    dir,
    page: String(page),
    tests: get("tests", "show"),
    ...(from && { from }),
    ...(to && { to }),
  });
  const { data, error } = useGet<{ jobs: Job[]; total: number; pageSize: number }>(`/jobs?${query}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const SortTh = ({
    field,
    right,
    className = "",
    children,
  }: {
    field: string;
    right?: boolean;
    className?: string;
    children: string;
  }) => {
    const on = sort === field;
    const Arrow = dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <Th
        aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}
        className={right ? "text-right" : className}
      >
        <button
          type="button"
          onClick={() => set({ sort: field, dir: on && dir === "desc" ? "asc" : "desc" })}
          className={`inline-flex items-center gap-1 hover:text-ink ${on ? "text-ink" : ""}`}
        >
          {children} <Arrow className={`size-3 ${on ? "" : "opacity-0"}`} aria-hidden />
        </button>
      </Th>
    );
  };

  return (
    <>
      <PageTitle title="Jobs" note="Refunds, payments, orders and messages. Open one to see what happened.">
        <Button
          tone="primary"
          icon={Plus}
          disabled={!canSend}
          title={canSend ? undefined : "Needs the operator role"}
          onClick={() => setAdding(true)}
        >
          New job
        </Button>
      </PageTitle>
      <div className="mb-5 flex flex-wrap gap-3">
        <Search value={get("q")} onChange={(q) => set({ q })} />
        <select
          aria-label="Status"
          className={`${inputClass} w-auto!`}
          value={get("state")}
          onChange={(e) => set({ state: e.target.value })}
        >
          <option value="">Any status</option>
          {STATUSES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Kind"
          className={`${inputClass} w-auto!`}
          value={get("type")}
          onChange={(e) => set({ type: e.target.value })}
        >
          <option value="">Any kind</option>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {KINDS[t].name}s
            </option>
          ))}
        </select>
        <select
          aria-label="Created"
          className={`${inputClass} w-auto!`}
          value={ownDates ? "own" : get("days", "0")}
          onChange={(e) => {
            const own = e.target.value === "own";
            setChoosing(own);
            set({ days: own || e.target.value === "0" ? "" : e.target.value, from: "", to: "" });
          }}
        >
          <option value="0">Any date</option>
          <option value="1">Last 24 hours</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="own">Choose dates</option>
        </select>
        {ownDates && (
          <span className="flex items-center gap-2 text-sm text-soft">
            <input
              type="date"
              aria-label="From day"
              className={`${inputClass} w-auto!`}
              value={get("from")}
              max={get("to") || undefined}
              onChange={(e) => set({ from: e.target.value })}
            />
            to
            <input
              type="date"
              aria-label="To day"
              className={`${inputClass} w-auto!`}
              value={get("to")}
              min={get("from") || undefined}
              onChange={(e) => set({ to: e.target.value })}
            />
          </span>
        )}
        <label className="flex h-9 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-accent"
            checked={get("tests") === "hide"}
            onChange={(e) => set({ tests: e.target.checked ? "hide" : "" })}
          />{" "}
          Hide tests
        </label>
      </div>
      <section aria-label="Jobs">
        {error ? (
          <ErrorText>{error.message}</ErrorText>
        ) : wrongOrder ? (
          <ErrorText>The first day is after the last one. Change one of the two dates.</ErrorText>
        ) : !data ? (
          <RowsSkeleton />
        ) : data.total === 0 ? (
          <div className="rounded-lg border border-line bg-card">
            <Empty icon={SearchX} title={filtered ? "No jobs match" : "No jobs yet"}>
              {filtered ? (
                <Button
                  className="mt-3"
                  onClick={() => {
                    setChoosing(false);
                    setParams({}, { replace: true });
                  }}
                >
                  Show all jobs
                </Button>
              ) : (
                "Press New job to send the first one."
              )}
            </Empty>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <Ledger>
                <thead>
                  <tr>
                    <SortTh field="created_at" className="max-sm:hidden">
                      Date
                    </SortTh>
                    <Th className="max-sm:hidden">Time</Th>
                    <Th className="max-sm:pl-0!">Order</Th>
                    <Th>Status</Th>
                    <SortTh field="amount_cents" right>
                      Amount
                    </SortTh>
                  </tr>
                </thead>
                <JobRows jobs={data.jobs} byDay={sort === "created_at"} />
              </Ledger>
            </div>
            <footer className="flex items-center justify-between py-3 text-sm text-muted">
              <span className="tabular-nums">
                {whole(data.total)} job{data.total === 1 ? "" : "s"}
              </span>
              <span className="flex items-center gap-2 tabular-nums">
                <Button
                  aria-label="Previous page"
                  icon={ChevronLeft}
                  disabled={page <= 1}
                  onClick={() => set({ page: String(page - 1) })}
                />
                {page} of {pages}
                <Button
                  aria-label="Next page"
                  icon={ChevronRight}
                  disabled={page >= pages}
                  onClick={() => set({ page: String(page + 1) })}
                />
              </span>
            </footer>
          </>
        )}
      </section>
      <JobDialog open={adding} onOpenChange={setAdding} />
    </>
  );
}
