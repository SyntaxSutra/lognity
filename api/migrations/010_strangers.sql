-- A business that a stranger opened may send so many jobs a day. NULL means no limit. Only
-- the server sets it, so an admin of the business cannot raise it.
ALTER TABLE businesses ADD COLUMN daily_jobs integer CHECK (daily_jobs > 0);
-- One line for each new job of such a business. The copy of the log is a moment behind, so
-- counting there would let a burst through.
CREATE TABLE job_slots (
  key         text PRIMARY KEY,
  business_id bigint NOT NULL REFERENCES businesses (id),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX job_slots_by_business ON job_slots (business_id, at);
