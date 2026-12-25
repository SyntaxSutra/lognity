-- Owned by the API. These two tables are the only original data in PostgreSQL.
CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash bytea PRIMARY KEY,            -- never the token itself
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

-- Everything below is a copy of the engine's log. It can be deleted at any time
-- and is rebuilt from GET /events.
CREATE TABLE copy_state (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  log_id   text NOT NULL                   -- which engine log this is a copy of
);

CREATE TABLE events (
  seq    bigint PRIMARY KEY,               -- makes copying safe to repeat
  type   text NOT NULL,
  job_id text NOT NULL,
  data   jsonb NOT NULL,
  at     timestamptz NOT NULL
);
CREATE INDEX events_by_job ON events (job_id, seq);

CREATE TABLE jobs (
  id           text PRIMARY KEY,
  user_id      bigint,                     -- no foreign key: the log decides, not us
  state        text NOT NULL,
  order_id     text,
  amount_cents bigint,
  currency     text,
  reason       text,
  simulate     text,
  attempts     integer NOT NULL DEFAULT 0,
  failures     integer NOT NULL DEFAULT 0,
  maybe_paid   boolean NOT NULL DEFAULT false,
  next_run_at  timestamptz,
  payment_id   text,
  last_error   text,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  last_seq     bigint NOT NULL
);
CREATE INDEX jobs_by_user ON jobs (user_id, last_seq DESC);
