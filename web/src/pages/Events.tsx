import { ChevronDown, ScrollText } from "lucide-react";
import { Fragment, useState } from "react";
import {
  Button,
  Card,
  CardTitle,
  Empty,
  ErrorText,
  inputClass,
  Mono,
  PageTitle,
  RowsSkeleton,
  Td,
  Th,
} from "../components/ui";
import type { JobEvent, System } from "../lib/api";
import { bytes, dateTime, explain, whole } from "../lib/format";
import { useGet, useOpenJob } from "../lib/hooks";

const TYPES = [
  "CREATED",
  "RUNNING",
  "UNKNOWN",
  "RECONCILING",
  "RETRY_WAIT",
  "RECOVERED",
  "DONE",
  "DEAD",
  "REQUEUED",
  "CANCELLED",
  "PAUSED",
  "RESUMED",
  "SETTINGS",
];
const INK: Record<string, string> = {
  DONE: "text-ok-ink",
  DEAD: "text-bad-ink",
  RECOVERED: "text-bad-ink",
  UNKNOWN: "text-warn-ink",
  RECONCILING: "text-warn-ink",
  RETRY_WAIT: "text-warn-ink",
};

export function Events() {
  const [type, setType] = useState("");
  const [job, setJob] = useState("");
  const [before, setBefore] = useState(0);
  const [opened, setOpened] = useState<number | null>(null);
  const [, openJob] = useOpenJob();
  const { data, error } = useGet<{ events: JobEvent[] }>(
    `/events?${new URLSearchParams({ type, job, before: String(before) })}`,
  );
  const events = data?.events ?? [];

  return (
    <>
      <PageTitle
        title="The log"
        note="Every change is one numbered record in the log. Replaying them in order rebuilds the whole system."
      />
      <LogFiles />
      <div className="mb-4 flex flex-wrap gap-3">
        <select
          aria-label="Event type"
          className={`${inputClass} w-auto!`}
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setBefore(0);
          }}
        >
          <option value="">All events</option>
          {TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Job ID"
          placeholder="Job ID, such as job-1"
          className={`${inputClass} sm:max-w-60`}
          value={job}
          onChange={(e) => {
            setJob(e.target.value);
            setBefore(0);
          }}
        />
      </div>
      <Card>
        {error ? (
          <div className="p-5">
            <ErrorText>{error.message}</ErrorText>
          </div>
        ) : !data ? (
          <RowsSkeleton />
        ) : events.length === 0 ? (
          <Empty icon={ScrollText} title="No events here">
            {type || job ? "Try another type or job." : "Send a job to write the first record."}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <Th>Number</Th>
                  <Th>Type</Th>
                  <Th>What happened</Th>
                  <Th>Job</Th>
                  <Th>Time</Th>
                  <Th aria-label="Record" />
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <Fragment key={e.seq}>
                    <tr className="border-t border-line">
                      <Td>
                        <Mono className="text-muted">{e.seq}</Mono>
                      </Td>
                      <Td>
                        <Mono className={INK[e.type] ?? "text-accent-ink"}>{e.type}</Mono>
                      </Td>
                      <Td className="min-w-52">{explain(e, e.job_type).title}</Td>
                      <Td>
                        {e.job_id === "engine" ? (
                          <span className="text-muted">engine</span>
                        ) : (
                          <button type="button" onClick={() => openJob(e.job_id)} className="hover:underline">
                            <Mono>{e.job_id}</Mono>
                          </button>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-soft tabular-nums">{dateTime(e.at)}</Td>
                      <Td className="text-right">
                        <button
                          type="button"
                          aria-expanded={opened === e.seq}
                          aria-label={`Show record ${e.seq}`}
                          onClick={() => setOpened(opened === e.seq ? null : e.seq)}
                          className="grid size-8 place-items-center rounded-md text-muted hover:bg-raised hover:text-ink"
                        >
                          <ChevronDown
                            className={`size-4 transition-transform ${opened === e.seq ? "rotate-180" : ""}`}
                          />
                        </button>
                      </Td>
                    </tr>
                    {opened === e.seq && (
                      <tr>
                        <td colSpan={6} className="px-5 pb-4">
                          <pre className="overflow-x-auto rounded-md bg-bg p-4 font-mono text-xs leading-relaxed text-soft">
                            {JSON.stringify(e.data, null, 2)}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="mt-4 flex gap-2">
        {before > 0 && <Button onClick={() => setBefore(0)}>Newest</Button>}
        {events.length === 50 && <Button onClick={() => setBefore(events.at(-1)!.seq)}>Older events</Button>}
      </div>
    </>
  );
}

// The real files: which records each one holds, and what the snapshot covers.
function LogFiles() {
  const stats = useGet<System>("/system").data?.stats;
  if (!stats) return null;
  const { segments, last_seq, snapshot_seq } = stats;
  const shown = segments.slice(-6);
  return (
    <Card className="mb-6">
      <CardTitle
        title="The log on disk"
        note={
          snapshot_seq > 0
            ? `A snapshot holds the state up to record ${whole(snapshot_seq)}. After a crash, only the records after it are read.`
            : "No snapshot yet. After a crash, the engine reads every record."
        }
      />
      <ol className="flex gap-2 overflow-x-auto px-5 pb-5">
        {segments.length > shown.length && (
          <li className="grid shrink-0 place-items-center px-2 text-sm text-muted">
            {segments.length - shown.length} older
          </li>
        )}
        {shown.map((s, i) => {
          const last = (shown[i + 1]?.first_seq ?? last_seq + 1) - 1;
          const active = i === shown.length - 1;
          return (
            <li
              key={s.first_seq}
              className={`min-w-44 flex-1 rounded-md border px-4 py-3 text-sm ${active ? "border-accent bg-accent/10" : "border-line bg-raised"}`}
            >
              <Mono className="font-medium">
                {last >= s.first_seq ? `${s.first_seq} – ${last}` : "empty"}
              </Mono>
              <span className="block text-xs text-soft">
                {bytes(s.bytes)},{" "}
                {active ? "being written" : last <= snapshot_seq ? "in the snapshot" : "closed"}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
