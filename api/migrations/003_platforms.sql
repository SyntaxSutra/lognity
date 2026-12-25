-- Other platforms can send refunds through Lognity. Each one sees only its own.
CREATE TABLE platforms (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name              text NOT NULL UNIQUE CHECK (length(name) BETWEEN 1 AND 60),
  brand_color       text NOT NULL DEFAULT '#0f3d2e' CHECK (brand_color ~ '^#[0-9a-f]{6}$'),
  allowed_origins   text[] NOT NULL DEFAULT '{}',        -- sites that may show the refund widget
  daily_limit_cents bigint CHECK (daily_limit_cents > 0), -- per currency, NULL = no limit
  created_at        timestamptz NOT NULL DEFAULT now(),
  disabled_at       timestamptz
);

CREATE TABLE api_keys (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  platform_id  bigint NOT NULL REFERENCES platforms (id),
  name         text NOT NULL,
  start        text NOT NULL,              -- the first characters, to recognise a key
  secret_hash  bytea NOT NULL UNIQUE,      -- never the key itself
  can_write    boolean NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at   timestamptz
);
CREATE INDEX api_keys_by_platform ON api_keys (platform_id);

CREATE TABLE webhook_endpoints (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  platform_id    bigint NOT NULL REFERENCES platforms (id),
  url            text NOT NULL,
  secret_version integer NOT NULL DEFAULT 1, -- the signing secret is derived, not stored
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX webhook_endpoints_by_platform ON webhook_endpoints (platform_id);

-- An outbox. A message is written in the same transaction as the job change it
-- reports, so it can neither be lost nor invented.
CREATE TABLE webhook_deliveries (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  endpoint_id  bigint NOT NULL REFERENCES webhook_endpoints (id) ON DELETE CASCADE,
  event_id     text NOT NULL,
  type         text NOT NULL,
  body         text NOT NULL,
  state        text NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'delivered', 'failed')),
  attempts     integer NOT NULL DEFAULT 0,
  next_at      timestamptz NOT NULL DEFAULT now(),
  last_status  integer,
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  UNIQUE (endpoint_id, event_id)
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries (next_at) WHERE state = 'waiting';
CREATE INDEX webhook_deliveries_by_age ON webhook_deliveries (created_at);

-- How far each log has been turned into messages. Not part of the copy, so
-- rebuilding the copy does not send everything again.
CREATE TABLE webhook_cursor (
  log_id text PRIMARY KEY,
  seq    bigint NOT NULL
);

-- A link that lets one customer claim one refund. The amount is fixed here.
CREATE TABLE refund_links (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash        bytea NOT NULL UNIQUE,
  platform_id       bigint NOT NULL REFERENCES platforms (id),
  order_id          text NOT NULL,
  amount_cents      bigint NOT NULL CHECK (amount_cents > 0),
  currency          text NOT NULL,
  order_total_cents bigint,
  payment_reference text,
  reason            text,                  -- chosen by the customer, once
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  claimed_at        timestamptz,
  job_id            text
);

-- What each platform has asked for. Checked under a lock before the engine
-- hears about it, for the daily limit and the order total.
CREATE TABLE reservations (
  key          text PRIMARY KEY,           -- the engine's idempotency key
  platform_id  bigint NOT NULL REFERENCES platforms (id),
  order_id     text NOT NULL,
  currency     text NOT NULL,
  amount_cents bigint NOT NULL,
  at           timestamptz NOT NULL DEFAULT now(),
  released     boolean NOT NULL DEFAULT false
);
CREATE INDEX reservations_by_time ON reservations (platform_id, at);
CREATE INDEX reservations_by_order ON reservations (platform_id, order_id);

-- Joining needs an invitation once the first account exists.
CREATE TABLE invites (
  token_hash bytea PRIMARY KEY,
  role       text CHECK (role IN ('viewer', 'operator', 'admin')),
  user_id    bigint REFERENCES users (id) ON DELETE CASCADE, -- set: a new password for this user
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK ((role IS NULL) <> (user_id IS NULL))
);
CREATE INDEX sessions_by_user ON sessions (user_id);

-- Used only in demo mode, when LOGNITY_SECRET is not set.
CREATE TABLE demo_secret (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  value    text NOT NULL
);

-- The audit log can be added to, but not changed.
CREATE FUNCTION audit_is_final() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN RAISE EXCEPTION 'the audit log cannot be changed'; END $$;
CREATE TRIGGER audit_is_final BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_is_final();

-- The copy gets new columns. Empty it, and the API fills it again from the log.
TRUNCATE events, jobs, copy_state;
ALTER TABLE jobs ADD COLUMN platform_id bigint;
ALTER TABLE jobs ADD COLUMN payment_reference text;
CREATE INDEX jobs_by_platform ON jobs (platform_id, created_at DESC) WHERE platform_id IS NOT NULL;
