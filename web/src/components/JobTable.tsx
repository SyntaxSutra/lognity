import { useEffect, useRef, useState } from "react";
import type { Job } from "../lib/api";
import { clock, day, money } from "../lib/format";
import { useOpenJob } from "../lib/hooks";
import { KINDS, problem, sender } from "../lib/plain";
import { StateBadge, Td, TestBadge } from "./ui";

// As in an account book, a day is written once, at its first line. That works
// only while the lines are in order of time.
export function JobRows({ jobs, byDay = true }: { jobs: Job[]; byDay?: boolean }) {
  const [, open] = useOpenJob();
  const known = useRef(new Set<string>());
  const [first] = useState(() => Date.now()); // what was here before the page is not news
  const fresh = (j: Job) => !known.current.has(j.id) && new Date(j.created_at).getTime() > first - 3000;
  useEffect(() => {
    for (const j of jobs) if (new Date(j.created_at).getTime() < Date.now() - 2500) known.current.add(j.id);
  });
  return (
    <tbody>
      {jobs.map((j, i) => {
        const date = day(j.created_at);
        const same = byDay && i > 0 && day(jobs[i - 1]!.created_at) === date;
        const trouble = j.state === "DEAD" ? problem(j) : null;
        const advice = trouble && (
          <>
            <span className="block">{trouble.what}</span>
            <span className="block text-ink">
              <b className="font-semibold">Next:</b> {trouble.next}
            </span>
          </>
        );
        return (
          <tr
            key={j.id}
            onClick={() => open(j.id)}
            className={`${fresh(j) ? "anim-new " : ""}cursor-pointer border-t border-line align-baseline transition-colors hover:bg-raised/60`}
          >
            <Td className="w-px whitespace-nowrap tabular-nums max-sm:hidden">
              <span className={same ? "sr-only" : "font-medium"}>{date}</span>
            </Td>
            <Td className="w-px whitespace-nowrap text-muted tabular-nums max-sm:hidden">
              {clock(j.created_at).slice(0, 5)}
            </Td>
            <Td className="max-sm:pl-0! sm:min-w-44">
              <button
                type="button"
                className="text-left font-mono text-sm font-medium break-all hover:underline"
              >
                {j.order_id}
              </button>
              {j.test && <TestBadge />}
              <span className="block text-sm text-muted">
                {KINDS[j.type].name}, {sender(j.key).toLowerCase()}
                <span className="sm:hidden">
                  , {date.replace(/ \d{4}$/, "")} {clock(j.created_at).slice(0, 5)}
                </span>
              </span>
              {advice && <span className="mt-1.5 block text-sm text-soft sm:hidden">{advice}</span>}
            </Td>
            <Td>
              <StateBadge state={j.state} />
              {advice && (
                <span className="mt-1 block max-w-96 text-sm text-soft max-sm:hidden">{advice}</span>
              )}
            </Td>
            <Td className="text-right font-medium whitespace-nowrap tabular-nums">
              {money(j.amount_cents, j.currency)}
            </Td>
          </tr>
        );
      })}
    </tbody>
  );
}
