import { CircleCheck, CirclePause, PlugZap, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { duration } from "../lib/format";
import { useNow, useStatus } from "../lib/hooks";
import { cause } from "../lib/plain";

const RECENT_MS = 20_000;

// Appears only when there is something to say.
export function EngineBanner() {
  const status = useStatus();
  const engine = status?.engine;
  const fresh = !!engine && engine.restartsSeen > 0 && Date.now() - engine.since < RECENT_MS + 2000;
  const now = useNow(!!engine && (!engine.up || fresh));
  if (!status || !engine) return null;
  const age = now - engine.since;

  if (!engine.up)
    return (
      <Banner icon={PlugZap} tone="border-bad/60 bg-bad/10" ink="text-bad-ink" title={`The engine stopped (${duration(age)})`}>
        Nothing is lost. Every job was saved first, and Lognity continues when the engine is back.
      </Banner>
    );
  if (fresh && age < RECENT_MS)
    return (
      <Banner icon={CircleCheck} tone="border-ok/60 bg-ok/10" ink="text-ok-ink"
        title={`Everything is running again${engine.lastDowntimeMs !== null ? ` after ${duration(engine.lastDowntimeMs)}` : ""}`}>
        {engine.interrupted === 0
          ? "None of your jobs was half-way when it stopped."
          : `${engine.interrupted} ${engine.interrupted === 1 ? "job was" : "jobs were"} half-way. Lognity asks if it already happened before it tries again.`}
      </Banner>
    );
  if (status.paused)
    return (
      <Banner icon={CirclePause} tone="border-warn/60 bg-warn/10" ink="text-warn-ink" title="Lognity is paused">
        New jobs are accepted and saved, but none is done until the owner of this server resumes it.
      </Banner>
    );
  if (status.alert)
    return (
      <Banner icon={TriangleAlert} tone="border-bad/60 bg-bad/10" ink="text-bad-ink" title={`${status.alert.failed} jobs failed in the last ${status.alert.minutes} minutes`}>
        Most common reason: {cause(status.alert.error, status.alert.type)}. <Link to="/app/jobs?state=DEAD" className="font-medium text-ink underline">See what to do</Link>
      </Banner>
    );
  return null;
}

function Banner({ icon: Icon, tone, ink, title, children }: { icon: typeof PlugZap; tone: string; ink: string; title: string; children: React.ReactNode }) {
  return (
    <div role="status" className={`mb-6 flex gap-3 rounded-md border px-4 py-3 ${tone}`}>
      <Icon className={`mt-0.5 size-5 shrink-0 ${ink}`} aria-hidden />
      <div>
        <p className={`font-semibold tabular-nums ${ink}`}>{title}</p>
        <p className="text-sm text-soft">{children}</p>
      </div>
    </div>
  );
}
