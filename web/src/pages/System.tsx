import { Gauge } from "lucide-react";
import type { ReactNode } from "react";
import { FlowMap } from "../components/FlowMap";
import { Card, CardTitle, Empty, ErrorText, PageTitle, RowsSkeleton } from "../components/ui";
import type { Overview, Sample, System as Data } from "../lib/api";
import { bytes, duration, whole } from "../lib/format";
import { useGet, useStatus } from "../lib/hooks";

const one = (n: number) => n.toFixed(n < 10 ? 1 : 0);
const NOW: { field: keyof Sample; name: string; format: (n: number) => string }[] = [
  { field: "completed_per_s", name: "Refunds paid per second", format: one },
  { field: "fsyncs_per_s", name: "Disk syncs per second", format: one },
  { field: "cpu_percent", name: "Engine CPU, of one core", format: (n) => `${one(n)}%` },
  { field: "memory_bytes", name: "Engine memory", format: bytes },
  { field: "log_bytes", name: "Log size on disk", format: bytes },
  { field: "running", name: "Busy workers", format: whole },
];

export default function System() {
  const { data, error } = useGet<Data>("/system");
  const latency = useGet<Overview>("/overview").data?.latency;
  const status = useStatus();
  if (error && !data) return <ErrorText>{error.message}</ErrorText>;
  const s = data?.stats;
  if (!data) return <RowsSkeleton />;
  if (!s)
    return (
      <Card>
        <Empty icon={Gauge} title="No numbers yet">
          They arrive a few seconds after the engine starts.
        </Empty>
      </Card>
    );
  const last = data.samples.at(-1);
  const diskUsed = 1 - s.disk_free_bytes / s.disk_total_bytes;
  const ms = (n: number | null | undefined) => (n == null ? "–" : duration(n));

  return (
    <>
      <PageTitle
        title="Metrics"
        note="Measured from the running engine every 2 seconds. The engine also offers /metrics for Prometheus."
      />
      {status && !status.engine.up && (
        <p className="mb-4 text-sm text-warn-ink">The engine is down, so these are the last known numbers.</p>
      )}
      <Card className="mb-6">
        <CardTitle
          title="How a refund travels"
          note="The log is written before any money moves, so a crash cannot make the engine forget."
        />
        <div className="px-5 pb-5">
          <FlowMap
            state={{
              engine: !status || status.engine.up ? (status?.paused ? "paused" : "up") : "down",
              provider: status?.providerUp ?? true,
              busy: s.running + s.waiting > 0,
            }}
          />
        </div>
      </Card>
      <Card className="mb-6">
        <h2 className="px-5 pt-4 font-semibold">Time from request to paid, last 24 hours</h2>
        <dl className="grid grid-cols-2 gap-5 p-5 sm:grid-cols-5">
          <Figure name="Half are faster than" value={ms(latency?.p50)} note="p50" />
          <Figure name="95 of 100" value={ms(latency?.p95)} note="p95" />
          <Figure name="99 of 100" value={ms(latency?.p99)} note="p99" />
          <Figure name="Refunds measured" value={latency ? whole(latency.jobs) : "–"} note="last 24 hours" />
          <Figure
            name="Needed a second try"
            value={latency?.jobs ? `${((latency.retried / latency.jobs) * 100).toFixed(1)}%` : "–"}
            note="of those refunds"
          />
        </dl>
      </Card>
      <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        {NOW.map((c) => (
          <Card key={c.field} className="p-4">
            <h2 className="text-sm text-soft">{c.name}</h2>
            <p className="text-xl font-semibold tabular-nums">{last ? c.format(last[c.field]) : "–"}</p>
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Meter
          name="Workers busy"
          value={s.running / s.settings.workers}
          note={`${s.running} of ${s.settings.workers} busy, ${s.waiting} refunds waiting for one`}
        />
        <Meter
          name="Disk used"
          value={diskUsed}
          note={`${bytes(s.disk_free_bytes)} free of ${bytes(s.disk_total_bytes)}. The engine refuses new refunds before the disk is full.`}
          warnAt={0.9}
        />
      </div>
      <p className="mt-6 text-sm text-muted">
        Engine running for {duration(s.uptime_ms)}, {whole(s.last_seq)} records written, {data.cores}{" "}
        processor cores on this machine.
      </p>
    </>
  );
}

const Figure = ({ name, value, note }: { name: string; value: string; note: string }) => (
  <div>
    <dt className="text-sm text-muted">{name}</dt>
    <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    <dd className="text-xs text-muted">{note}</dd>
  </div>
);

function Meter({
  name,
  value,
  note,
  warnAt = 2,
}: {
  name: string;
  value: number;
  note: ReactNode;
  warnAt?: number;
}) {
  const percent = Math.min(100, Math.round(value * 100));
  return (
    <Card className="p-5">
      <p className="mb-2 flex justify-between">
        <span className="text-sm text-soft">{name}</span>
        <span className="font-semibold tabular-nums">
          {percent}%{value >= warnAt && " – nearly full"}
        </span>
      </p>
      <div
        role="meter"
        aria-label={name}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 overflow-hidden rounded-full bg-raised"
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${value >= warnAt ? "bg-bad" : "bg-accent"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-muted">{note}</p>
    </Card>
  );
}
