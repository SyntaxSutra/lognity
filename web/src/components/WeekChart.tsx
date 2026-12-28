import { useState } from "react";
import { Link } from "react-router";
import { whole } from "../lib/format";

const HEIGHT = 96; // of the tallest bar, in pixels

const dayName = (day: string) =>
  new Date(`${day}T00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
// How many jobs came in on each of the last seven days. A day opens its jobs.
export function WeekChart({ days, more = "" }: { days: { day: string; jobs: number }[]; more?: string }) {
  const [at, setAt] = useState<number | null>(null); // the day under the mouse or the keyboard
  const most = Math.max(...days.map((d) => d.jobs));
  const total = days.reduce((sum, d) => sum + d.jobs, 0);
  return (
    <section aria-labelledby="week" className="rounded-lg border border-line bg-card p-5 shadow-card">
      <h2 id="week" className="text-2xl font-semibold">
        Jobs per day
      </h2>
      <p className="text-sm text-soft" aria-hidden={at !== null}>
        {at !== null
          ? `${dayName(days[at]!.day)}: ${days[at]!.jobs ? `${whole(days[at]!.jobs)} job${days[at]!.jobs === 1 ? "" : "s"}` : "no jobs"}`
          : total
            ? `${whole(total)} in the last 7 days`
            : "None in the last 7 days"}
      </p>
      <ul className="mt-4 grid grid-cols-7" onPointerLeave={() => setAt(null)}>
        {days.map(({ day, jobs }, i) => {
          const date = new Date(`${day}T00:00`);
          const long = dayName(day);
          const dim = at !== null && at !== i;
          const name =
            i === days.length - 1 ? "Today" : date.toLocaleDateString("en-GB", { weekday: "short" });
          return (
            <li key={day}>
              <Link
                to={`/app/jobs?from=${day}&to=${day}${more}`}
                onPointerEnter={() => setAt(i)}
                onFocus={() => setAt(i)}
                onBlur={() => setAt(null)}
                className="group flex flex-col items-center rounded-md pt-1 hover:bg-raised/60"
              >
                <span
                  className="flex w-full flex-col items-center justify-end border-b border-muted"
                  style={{ height: HEIGHT + 24 }}
                >
                  <span className={`text-sm tabular-nums ${jobs ? "font-medium" : "text-muted"}`}>
                    {whole(jobs)}
                    <span className="sr-only">
                      {" "}
                      job{jobs === 1 ? "" : "s"}, {long},{" "}
                    </span>
                  </span>
                  {jobs > 0 && (
                    <span
                      className={`anim-sprout mt-1 w-6 rounded-t-[4px] bg-ok transition-[height,width,opacity] duration-300 group-hover:w-8 ${dim ? "opacity-40" : ""}`}
                      style={{ height: Math.max(3, (jobs / most) * HEIGHT), animationDelay: `${i * 50}ms` }}
                    />
                  )}
                </span>
                <span className={`py-1.5 text-xs ${name === "Today" ? "font-semibold" : "text-soft"}`}>
                  {name}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
