import type { ReactNode } from "react";
import type { Job, JobEvent } from "../lib/api";
import { clock, dateTime, money, shortKey } from "../lib/format";
import { useGet, useOpenJob } from "../lib/hooks";
import { KINDS, problem, sender, story } from "../lib/plain";
import { CancelButton, RetryButton } from "./JobActions";
import { Timeline } from "./Timeline";
import { Drawer } from "./Dialog";
import { ErrorText, RowsSkeleton, StateBadge, TestBadge } from "./ui";

export function JobDrawer() {
  const [id, open] = useOpenJob();
  const { data, error, isPlaceholderData } = useGet<{ job: Job; events: JobEvent[] }>(
    id && `/jobs/${encodeURIComponent(id)}`,
  );
  const ready = data && !isPlaceholderData && data.job.id === id;
  return (
    <Drawer open={id !== null} onClose={() => open(null)} title={ready ? data.job.order_id : (id ?? "")}>
      {error ? <ErrorText>{error.message}</ErrorText> : ready ? <Details {...data} /> : <RowsSkeleton />}
    </Drawer>
  );
}

function Details({ job, events }: { job: Job; events: JobEvent[] }) {
  const trouble = job.state === "DEAD" ? problem(job) : null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="display text-4xl font-medium tabular-nums">
          {job.amount_cents === null ? KINDS[job.type].name : money(job.amount_cents, job.currency)}
        </span>
        <StateBadge state={job.state} />
        {job.test && <TestBadge />}
      </div>
      {trouble ? (
        <div className="border-l-2 border-bad pl-4">
          <p className="font-semibold text-bad-ink">{trouble.what}</p>
          <p className="mt-1">
            <b className="font-semibold">Next step:</b> {trouble.next}
          </p>
          <div className="mt-3">
            <RetryButton job={job} />
          </div>
        </div>
      ) : (
        <p className="border-l-2 border-accent pl-4 text-[1.0625rem] leading-relaxed">{story(job, events)}</p>
      )}
      <CancelButton job={job} />
      <div>
        <h3 className="display mb-2 text-xl font-semibold">What happened</h3>
        <Timeline events={events} type={job.type} />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-t border-line pt-5 text-sm">
        <Row name="Kind">{KINDS[job.type].name}</Row>
        <Row name="Created">{dateTime(job.created_at)}</Row>
        <Row name="Sent by">{sender(job.key)}</Row>
        {job.reason && <Row name="Note">{job.reason}</Row>}
      </dl>
      <details className="border-t border-line pt-4 text-sm">
        <summary className="w-fit font-medium text-soft hover:text-ink">Technical details</summary>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 font-mono text-[0.8125rem]">
          <Row name="Job ID">{job.id}</Row>
          <Row name={job.type === "refund" || job.type === "payment" ? "Payment ID" : "Result ID"}>
            {job.payment_id ?? "none yet"}
          </Row>
          {job.payment_reference && <Row name="Original payment">{job.payment_reference}</Row>}
          <Row name="Idempotency key">{shortKey(job.key)}</Row>
          <Row name="Attempts">
            {job.attempts}
            {job.lookups > 0 && ` + ${job.lookups} check${job.lookups > 1 ? "s" : ""}`}
          </Row>
          {job.last_error && <Row name="Last error">{job.last_error}</Row>}
        </dl>
        <ol className="mt-3 border-t border-line pt-3 font-mono text-xs text-soft">
          {events.map((e) => (
            <li key={e.seq} className="flex gap-3 py-0.5">
              <span className="w-12 text-right text-muted">#{e.seq}</span>
              <span className="w-28">{e.type}</span>
              <span>{clock(e.at)}</span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <>
    <dt className="font-sans text-muted">{name}</dt>
    <dd className="min-w-0 break-words">{children}</dd>
  </>
);
