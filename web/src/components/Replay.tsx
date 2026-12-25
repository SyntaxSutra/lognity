// The hero's toy: one refund, printed as log lines. Press the button while the
// money is moving and see how the log picks up the thread. It runs in the
// browser only; the real thing is in the Crash Laboratory.
import { Plug, RotateCcw, Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type Line = { n: number | null; name: string; text: string; tone?: "bad" | "good" };
const START: Line[] = [
  { n: 1, name: "CREATED", text: "Refund of ₹499 for Asha, key ret-8812" },
  { n: 2, name: "RUNNING", text: "About to ask the bank to pay" },
];
const CALM: Line[] = [{ n: 3, name: "DONE", text: "Bank paid it as pay-5521", tone: "good" }];
const CRASH: Line[] = [
  { n: null, name: "", text: "Server lost power. The bank had already paid.", tone: "bad" },
  { n: 3, name: "RECOVERED", text: "Back up. Line 2 has no ending, so something was going on" },
  { n: 4, name: "RECONCILING", text: "Asking the bank: did you pay key ret-8812?" },
  { n: 5, name: "DONE", text: "It did, as pay-5521. Nothing is sent again", tone: "good" },
];

export type Phase = "run" | "down" | "back" | "done";
export function Replay({ onPhase }: { onPhase?: (phase: Phase) => void }) {
  const [lines, setLines] = useState<Line[]>([START[0]!]);
  const [cut, setCut] = useState(false);
  const [run, setRun] = useState(0);
  const timers = useRef<number[]>([]);
  const play = (more: Line[], first: number, gap: number) => {
    timers.current.forEach(clearTimeout);
    timers.current = more.map((l, i) => window.setTimeout(() => setLines((old) => [...old, l]), first + i * gap));
  };
  useEffect(() => {
    setLines([START[0]!]);
    setCut(false);
    play([START[1]!], 900, 0);
    return () => timers.current.forEach(clearTimeout);
  }, [run]);
  const finished = lines.at(-1)?.name === "DONE";
  const moving = lines.length === 2 && !cut;
  const phase: Phase = finished ? "done" : !cut ? "run" : lines.length < 4 ? "down" : "back";
  useEffect(() => onPhase?.(phase), [phase, onPhase]);
  return (
    <div className="rounded-md bg-card text-ink shadow-[0_24px_60px_-20px_rgb(0_0_0/.55)]">
      <div className="flex items-center justify-between border-b border-line px-5 py-3 text-sm">
        <span className="font-semibold">refunds.log</span>
        <span className="flex items-center gap-2 text-soft"><span className={`size-2 rounded-full ${cut && lines.length === 3 ? "bg-bad" : "bg-ok"}`} />{cut && lines.length === 3 ? "server down" : "server up"}</span>
      </div>
      <ol className="min-h-[17.5rem] px-5 py-3 text-[0.9rem]" aria-live="polite">
        {lines.map((l, i) => l.n === null ? (
          <li key={i} className="anim-rise my-2 flex items-center gap-2 border-y border-dashed border-bad py-2 font-medium text-bad-ink"><Zap className="size-4 shrink-0" aria-hidden />{l.text}</li>
        ) : (
          <li key={i} className="anim-rise grid grid-cols-[1.4rem_1fr] gap-x-2 py-1.5 sm:grid-cols-[1.4rem_7.4rem_1fr]">
            <span className="font-mono text-muted">{l.n}</span>
            <span className={`font-mono text-[0.8rem] leading-6 font-medium ${l.tone === "good" ? "text-ok-ink" : ""}`}>{l.name}</span>
            <span className="col-start-2 text-soft sm:col-start-3">{l.text}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-4">
        <p className="text-sm">{finished ? <><b>Asha got ₹499 once.</b> {cut ? "Even so." : "That was the easy way."}</> : cut ? (phase === "down" ? "The server is off" : "Reading the log again") : "The money is moving now"}</p>
        {finished ? (
          <button type="button" onClick={() => setRun(run + 1)} className="flex h-10 items-center gap-2 rounded-md border border-line px-4 text-sm font-semibold hover:bg-raised"><RotateCcw className="size-4" aria-hidden />{cut ? "Again" : "Now pull the plug"}</button>
        ) : (
          <span className="flex gap-2">
            <button type="button" disabled={!moving} onClick={() => play(CALM, 200, 0)} className="h-10 rounded-md px-3 text-sm font-semibold text-soft hover:bg-raised disabled:opacity-40">Let it finish</button>
            <button type="button" disabled={!moving} onClick={() => { setCut(true); play(CRASH, 100, 1300); }} className="flex h-10 items-center gap-2 rounded-md bg-[#b3261e] px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-40"><Plug className="size-4" aria-hidden />Pull the plug</button>
          </span>
        )}
      </div>
    </div>
  );
}
