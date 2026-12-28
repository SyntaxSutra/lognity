import { Ban, RotateCw } from "lucide-react";
import { api, type Job } from "../lib/api";
import { useAction, useCan } from "../lib/hooks";
import { KINDS } from "../lib/plain";
import { Confirm } from "./Dialog";
import { Button } from "./ui";

export function RetryButton({ job }: { job: Job }) {
  const allowed = useCan("operator");
  const k = KINDS[job.type];
  const name = k.name.toLowerCase();
  const retry = useAction(
    () => api(`/jobs/${job.id}/retry`, { method: "POST" }),
    `${job.order_id} is being tried again`,
  );
  if (job.state !== "DEAD") return null;
  return (
    <Confirm
      title={`Retry ${job.order_id}?`}
      action={`Retry ${name}`}
      onConfirm={() => retry.mutate()}
      trigger={
        <Button
          icon={RotateCw}
          busy={retry.isPending}
          disabled={!allowed}
          title={allowed ? undefined : "Needs the operator role"}
        >
          Retry
        </Button>
      }
    >
      {job.maybe_paid
        ? `${k.maybe}. Lognity asks the ${k.service} first, and does it only if it did not happen. `
        : `${k.nothing} so far. `}
      It stays the same {name}, so it cannot be done twice.
    </Confirm>
  );
}

export function CancelButton({ job }: { job: Job }) {
  const allowed = useCan("operator");
  const k = KINDS[job.type];
  const name = k.name.toLowerCase();
  const cancel = useAction(
    () => api(`/jobs/${job.id}/cancel`, { method: "POST" }),
    `${job.order_id} cancelled`,
  );
  if ((job.state !== "PENDING" && job.state !== "RETRY_WAIT") || job.maybe_paid || !allowed) return null;
  return (
    <Confirm
      title={`Cancel ${job.order_id}?`}
      action={`Cancel ${name}`}
      danger
      onConfirm={() => cancel.mutate()}
      trigger={<Button icon={Ban} busy={cancel.isPending}>{`Cancel ${name}`}</Button>}
    >
      {k.nothing} yet, and now it never will be done. This cannot be undone.
    </Confirm>
  );
}
