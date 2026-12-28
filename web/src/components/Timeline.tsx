import type { JobEvent, JobType } from "../lib/api";
import { clock, day, explain } from "../lib/format";

// Filled pine: it is done. Red: it needs somebody. A ring: a step on the way.
const DOT: Record<string, string> = { DONE: "border-ok bg-ok", DEAD: "border-bad bg-bad" };

export function Timeline({ events, type }: { events: JobEvent[]; type: JobType }) {
  return (
    <ol className="border-t border-line">
      {events.map((e, i) => {
        const { title, detail } = explain(e, type);
        const date = day(e.at);
        const newDay = i === 0 || day(events[i - 1]!.at) !== date;
        return (
          <li key={e.seq} className="anim-fade">
            {newDay && <p className="pt-3 pb-1 text-sm text-muted">{date}</p>}
            <div className="relative grid grid-cols-[4.25rem_1rem_minmax(0,1fr)] gap-x-2 py-2">
              <time
                dateTime={new Date(e.at).toISOString()}
                className="text-sm leading-6 text-muted tabular-nums"
              >
                {clock(e.at)}
              </time>
              <span aria-hidden className="relative flex justify-center">
                {i < events.length - 1 && <span className="absolute top-4 -bottom-6 w-px bg-line" />}
                <span
                  className={`relative mt-[0.4375rem] size-2.5 rounded-full border-2 ${DOT[e.type] ?? "border-muted bg-card"}`}
                />
              </span>
              <div>
                <p className="leading-6 font-medium">{title}</p>
                {detail && <p className="text-sm break-words text-soft">{detail}</p>}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
