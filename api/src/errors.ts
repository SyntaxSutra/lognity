// What a caller should do next, for each error code. Every error of /v1 has it.
const NEXT: Record<string, string> = {
  bad_key: "Copy a key from Connect in the dashboard. A revoked key never works again.",
  read_only_key: "Use a key that may send, or make one on Connect.",
  bad_request: "Fix the field that the error names, then send it again with the same key.",
  key_reused:
    "Use a new Idempotency-Key for a new job. To try the same job again, send exactly the same data.",
  over_order_total: "Check whether this order was already paid or refunded: GET /v1/jobs?order_id=...",
  daily_jobs: "Send it again tomorrow, with the same key. The owner of this Lognity sets the limit.",
  daily_limit: "Wait, or ask an admin to raise the daily limit under Connect.",
  not_found: "Check the ID, and that the key belongs to the right business.",
  not_allowed: "Read the job first to see its status: GET /v1/jobs/{id}",
  demo_only: "Remove simulate.",
  try_again: "Send the same request again with the same key. That is always safe.",
  internal: "Send the same request again with the same key. That is always safe.",
  rate_limited: "Wait a few seconds, then send the same request again.",
  no_such_address: "Check the address and the method. /v1/openapi.json lists all of them.",
  too_large: "Send at most 16 KB.",
};

export const failure = (code: string, error: string) => ({
  code,
  error,
  ...(NEXT[code] && { next: NEXT[code] }),
});
