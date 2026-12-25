import type { Job } from "../lib/api";
import { clock, day, money } from "../lib/format";
import { useOpenJob } from "../lib/hooks";
import { cause, KINDS, sender } from "../lib/plain";
import { StateBadge, Td } from "./ui";

// As in an account book, a day is written once, at its first line. That works
// only while the lines are in order of time.
export function JobRows({ jobs, byDay = true }: { jobs: Job[]; byDay?: boolean }) {
  const [, open] = useOpenJob();
  return (
    <tbody>
      {jobs.map((j, i) => {
        const date = day(j.created_at);
        const same = byDay && i > 0 && day(jobs[i - 1]!.created_at) === date;
        return (
          <tr key={j.id} onClick={() => open(j.id)} className="cursor-pointer border-t border-line align-baseline hover:bg-raised/60">
            <Td className="w-px whitespace-nowrap tabular-nums max-sm:hidden"><span className={same ? "sr-only" : "font-medium"}>{date}</span></Td>
            <Td className="w-px whitespace-nowrap text-muted tabular-nums max-sm:hidden">{clock(j.created_at).slice(0, 5)}</Td>
            <Td className="max-sm:pl-0!">
              <button type="button" className="text-left font-mono text-sm font-medium break-all hover:underline">{j.order_id}</button>
              <span className="block text-sm text-muted">{KINDS[j.type].name}, {sender(j.key).toLowerCase()}<span className="sm:hidden">, {date.replace(/ \d{4}$/, "")} {clock(j.created_at).slice(0, 5)}</span></span>
            </Td>
            <Td><StateBadge state={j.state} />{j.state === "DEAD" && <span className="mt-0.5 block max-w-72 text-sm text-soft max-sm:hidden">{cause(j.last_error, j.type)}</span>}</Td>
            <Td className="text-right font-medium whitespace-nowrap tabular-nums">{money(j.amount_cents, j.currency)}</Td>
          </tr>
        );
      })}
    </tbody>
  );
}
