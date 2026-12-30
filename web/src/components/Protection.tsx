// The measured proof: 200 random kills with the protection off, and the same with it on.
import { useMemo, useState } from "react";

// From docs/design/benchmarks.md, "Does the test notice a broken system?"
const MEASURED = { off: { jobs: 543, twice: 75 }, on: { jobs: 548, twice: 0 } };

// Which dots are red is chosen here. How many is measured.
function pick(count: number, from: number): Set<number> {
  const chosen = new Set<number>();
  for (let n = 7; chosen.size < count; n = (n * 1103515245 + 12345) % 2147483648) chosen.add(n % from);
  return chosen;
}

export function Protection() {
  const [on, setOn] = useState(false);
  const now = on ? MEASURED.on : MEASURED.off;
  const red = useMemo(() => pick(MEASURED.off.twice, MEASURED.off.jobs), []);
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:items-center">
      <div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onClick={() => setOn(!on)}
          className="group flex items-center gap-4 rounded-lg text-left text-xl font-semibold outline-offset-8"
        >
          <span
            aria-hidden
            className={`relative h-9 w-16 shrink-0 rounded-full transition-colors duration-300 ${on ? "bg-accent-fill" : "bg-[#b3261e]"}`}
          >
            <span
              className={`absolute top-1 left-1 size-7 rounded-full bg-white shadow transition-transform duration-300 ${on ? "translate-x-7" : ""}`}
            />
          </span>
          <span>
            Protection <span aria-hidden>{on ? "on" : "off"}</span>
          </span>
        </button>
        <p role="status" className="mt-8">
          <span
            key={String(on)}
            className={`display anim-pop block origin-left text-7xl font-bold tracking-[-0.04em] tabular-nums sm:text-8xl ${on ? "text-ok-ink" : "text-bad-ink"}`}
          >
            {now.twice}
          </span>
          <span className="mt-1 block text-lg text-soft">of {now.jobs} jobs were done twice</span>
        </p>
        <p className="mt-6 text-sm text-muted">
          Off means that the bank does not recognise a repeated request, and that the engine does not ask
          before it tries again. 200 random kills each, measured on 25 December 2026 on a laptop with a
          simulated bank. Each dot is one job. How many are red is measured, which ones is not.
        </p>
      </div>
      <div aria-hidden className="grid grid-cols-[repeat(auto-fill,minmax(0.75rem,1fr))] gap-1 sm:gap-1.5">
        {Array.from({ length: now.jobs }, (_, i) => {
          const twice = !on && red.has(i);
          return (
            <span
              key={i}
              style={{ transitionDelay: `${(i % 29) * 12 + Math.floor(i / 29) * 14}ms` }}
              className={`aspect-square rounded-full transition-[background-color,scale] duration-300 hover:scale-150 ${twice ? "scale-125 bg-bad" : on ? "bg-accent" : "bg-muted/45"}`}
            />
          );
        })}
      </div>
    </div>
  );
}
