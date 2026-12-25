-- viewer: looks. operator: sends, retries and cancels refunds, runs the lab.
-- admin: also pauses the engine, changes settings and roles, reads the audit log.
ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'viewer'
  CHECK (role IN ('viewer', 'operator', 'admin'));
UPDATE users SET role = 'admin' WHERE id = (SELECT min(id) FROM users);

-- Who did what. Not part of the copy, so a rebuild keeps it.
CREATE TABLE audit_log (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at      timestamptz NOT NULL DEFAULT now(),
  user_id bigint,
  email   text NOT NULL,
  action  text NOT NULL,
  target  text,
  detail  jsonb
);

-- The copy gets new columns. Empty it, and the API fills it again from the log.
TRUNCATE events, jobs, copy_state;
ALTER TABLE jobs ADD COLUMN key text NOT NULL;
ALTER TABLE jobs ADD COLUMN lookups integer NOT NULL DEFAULT 0;
DROP INDEX jobs_by_user;
CREATE INDEX jobs_by_created ON jobs (created_at DESC);
CREATE INDEX events_by_time ON events (at);
CREATE INDEX jobs_by_state ON jobs (state, updated_at DESC);
