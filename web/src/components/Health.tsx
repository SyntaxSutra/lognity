import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { Popover } from "radix-ui";
import { api } from "../lib/api";

export interface HealthInfo { ok: boolean; parts: Record<"website" | "database" | "engine" | "payments", boolean> }

const PARTS = [
  ["website", "Website", ""],
  ["database", "Database", "Nobody can log in until it is back."],
  ["engine", "Refund engine", "Saved refunds are safe and continue when it is back."],
  ["payments", "Payment company", "Refunds wait and are tried again by themselves."],
] as const;

export const useHealth = () =>
  useQuery({
    queryKey: ["health"],
    queryFn: () => api<HealthInfo>("/health").catch((): HealthInfo => ({ ok: false, parts: { website: false, database: false, engine: false, payments: false } })),
    refetchInterval: (q) => (q.state.data?.ok ? 10_000 : 2_000),
  }).data;

export function HealthList({ health }: { health: HealthInfo | undefined }) {
  if (!health) return <p className="flex items-center gap-2 text-sm text-soft"><LoaderCircle className="size-4 animate-spin" aria-hidden /> Checking every part</p>;
  // Without the website nothing is known about the others.
  const known = health.parts.website ? PARTS : PARTS.slice(0, 1);
  return (
    <div className="text-left text-sm">
      <ul className="space-y-2.5">
        {known.map(([id, name, meaning]) => (
          <li key={id} className="flex gap-2.5">
            {health.parts[id] ? <CircleCheck className="size-5 shrink-0 text-ok-ink" aria-hidden /> : <CircleX className="size-5 shrink-0 text-bad-ink" aria-hidden />}
            <span><b className="font-semibold">{name}</b> {health.parts[id] ? "is running" : "is not answering"}
              {!health.parts[id] && meaning && <span className="block text-soft">{meaning}</span>}</span>
          </li>
        ))}
      </ul>
      {!health.ok && <p className="mt-3 border-t border-line pt-3 text-soft">If it does not come back within a minute, start Lognity again. With Docker: <code className="rounded-sm bg-raised px-1.5 py-0.5 font-mono text-xs text-ink">docker compose up -d</code></p>}
    </div>
  );
}

export function HealthButton({ connected, paused }: { connected: boolean; paused?: boolean }) {
  const health = useHealth();
  const [dot, text] = !connected ? ["bg-warn", "Reconnecting"] : !health ? ["bg-muted", "Checking"] : !health.ok ? ["bg-bad", "Problem"] : paused ? ["bg-warn", "Paused"] : ["bg-ok", "All running"];
  return (
    <Popover.Root>
      <Popover.Trigger className="flex h-9 items-center gap-2 rounded-md px-2 text-sm text-soft hover:text-ink">
        <span className={`size-2.5 rounded-full ${dot}`} aria-hidden /><span role="status" className="max-sm:sr-only">{text}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={8} collisionPadding={12} aria-label="Health check" className="anim-fade z-50 w-[min(20rem,calc(100vw-2rem))] rounded-md border border-line bg-card p-4 shadow-lg">
          <h2 className="mb-3 font-semibold">Health check</h2>
          <HealthList health={health} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
