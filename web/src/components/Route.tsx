import {
  Ban,
  Check,
  Landmark,
  MousePointerClick,
  NotebookPen,
  PlugZap,
  Search,
  Store,
  Undo2,
  Unplug,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode, type Ref, useImperativeHandle } from "react";
import type { LabRun } from "../lib/api";
import type { Route3d, RouteState } from "../lib/route3d";
import { usePicture } from "../lib/use-picture";

type Code = LabRun["steps"][number]["code"];
// What each step means, and which of the three places it happens in.
export const STEPS: Record<Code, { text: string; icon: LucideIcon; at: 0 | 1 | 2; bad?: boolean }> = {
  sent: { text: "Your shop asks for a refund of ₹499", icon: Store, at: 0 },
  saved: { text: "Lognity writes it down before it does anything else", icon: NotebookPen, at: 1 },
  no_answer: { text: "Your shop gets no answer", icon: Ban, at: 0, bad: true },
  crash: { text: "The server stops, right after the money was sent", icon: PlugZap, at: 1, bad: true },
  recovered: { text: "The server is back and reads what it had written down", icon: Undo2, at: 1 },
  again: {
    text: "The same request arrives again. Lognity knows it and makes nothing new",
    icon: MousePointerClick,
    at: 1,
  },
  trouble: { text: "The money is sent, but the reply gets lost", icon: Unplug, at: 2, bad: true },
  checked: { text: "Lognity asks the simulator if it already paid", icon: Search, at: 2 },
  result: { text: "The customer has the money", icon: Check, at: 2 },
};

// Shows the steps of a run one after the other, because the real ones are too fast to
// follow. A run that nobody watched, because it was over before, is there at once.
export function usePaced(run: LabRun | null, pace: number, watched = true) {
  const id = run?.startedAt ?? 0;
  const [seen, setSeen] = useState({ id: 0, shown: 0 });
  const shown = !run ? 0 : seen.id === id ? seen.shown : watched ? 1 : run.steps.length;
  const more = !!run && shown < run.steps.length;
  useEffect(() => {
    if (run && seen.id !== id) setSeen({ id, shown });
    if (!more) return;
    const timer = setTimeout(() => setSeen({ id, shown: shown + 1 }), pace);
    return () => clearTimeout(timer);
  }, [id, more, shown]);
  return { steps: run?.steps.slice(0, shown) ?? [], ended: !!run && run.finished && !more, more };
}

export type RouteHandle = Pick<Route3d, "burst">;
const PLACES: [string, LucideIcon][] = [
  ["Your shop", Store],
  ["Lognity", NotebookPen],
  ["Simulator", Landmark],
];
// The way of a refund in 3D, or with flat icons until that is loaded and where it cannot run.
export function Route({
  at,
  bad,
  done,
  notes,
  ref,
}: RouteState & { notes?: [ReactNode, ReactNode, ReactNode]; ref?: Ref<RouteHandle> }) {
  const { host, picture, solid } = usePicture<Route3d>((h, lost) =>
    import("../lib/route3d").then((m) => m.openRoute(h, lost)),
  );
  useEffect(() => picture.current?.show({ at, bad, done }), [at, bad, done, solid]);
  useImperativeHandle(ref, () => ({ burst: (n, pays) => picture.current?.burst(n, pays) }), []);
  return (
    <div className="relative" data-3d={solid ? "ready" : "flat"}>
      <div
        ref={host}
        aria-hidden
        className={`relative h-44 sm:h-52 ${solid ? "anim-fade" : "pointer-events-none -mb-44 opacity-0 sm:-mb-52"}`}
      />
      <div className="relative grid grid-cols-3">
        {!solid && <span className="absolute top-6 right-[16.7%] left-[16.7%] h-0.5 bg-line" />}
        {!solid && (
          <span
            className={`absolute top-6 left-[16.7%] h-0.5 transition-[width] duration-700 ${bad ? "bg-bad" : "bg-ok"}`}
            style={{ width: `${(done ? 2 : (at ?? 0)) * 33.3}%` }}
          />
        )}
        {PLACES.map(([name, Icon], i) => {
          const on = done || i === at;
          return (
            <span key={name} className="relative flex flex-col items-center gap-2 text-center text-sm">
              {!solid && (
                <span
                  className={`grid size-12 place-items-center rounded-full border-2 bg-card transition-all duration-500 ${on ? (bad ? "scale-110 border-bad text-bad-ink" : "scale-110 border-ok text-ok-ink") : "border-line text-muted"}`}
                >
                  <Icon className="size-5" />
                </span>
              )}
              {notes ? notes[i] : <span className={on ? "font-semibold" : "text-soft"}>{name}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}
