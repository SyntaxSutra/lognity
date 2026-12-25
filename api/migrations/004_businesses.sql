-- A platform is now called a business, and people belong to businesses. Every
-- request reads or changes the data of one business only.
ALTER TABLE platforms RENAME TO businesses;
ALTER TABLE businesses DROP CONSTRAINT platforms_name_key; -- or one business could find out the names of others
ALTER TABLE api_keys RENAME COLUMN platform_id TO business_id;
ALTER TABLE webhook_endpoints RENAME COLUMN platform_id TO business_id;
ALTER TABLE refund_links RENAME COLUMN platform_id TO business_id;
ALTER TABLE reservations RENAME COLUMN platform_id TO business_id;

-- Older refunds in the engine's log name no business, and the log cannot change.
-- They belong to the home business, also after a rebuild.
ALTER TABLE businesses ADD COLUMN home boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX businesses_home ON businesses (home) WHERE home;
INSERT INTO businesses (name, home) VALUES ('My business', true);

-- viewer: looks. operator: sends, retries and cancels. admin: also keys, webhooks and people.
CREATE TABLE members (
  user_id     bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  business_id bigint NOT NULL REFERENCES businesses (id),
  role        text NOT NULL CHECK (role IN ('viewer', 'operator', 'admin')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, business_id)
);
CREATE INDEX members_by_business ON members (business_id);
-- Until now everybody saw everything, so nobody loses access here.
INSERT INTO members (user_id, business_id, role) SELECT u.id, b.id, u.role FROM users u CROSS JOIN businesses b;

-- The owner runs the server that all businesses share: pause, settings, new businesses.
ALTER TABLE users ADD COLUMN owner boolean NOT NULL DEFAULT false;
UPDATE users SET owner = (role = 'admin');
ALTER TABLE users DROP COLUMN role;

ALTER TABLE invites ADD COLUMN business_id bigint REFERENCES businesses (id);
UPDATE invites SET business_id = (SELECT id FROM businesses WHERE home) WHERE role IS NOT NULL;
ALTER TABLE invites ADD CHECK ((role IS NULL) = (business_id IS NULL));

ALTER TABLE audit_log ADD COLUMN business_id bigint; -- NULL: something about the whole server
CREATE INDEX audit_log_by_business ON audit_log (business_id, id);

-- The copy gets a new column. Empty it, and the API fills it again from the log.
TRUNCATE events, jobs, copy_state;
DROP INDEX jobs_by_platform;
ALTER TABLE jobs DROP COLUMN platform_id;
ALTER TABLE jobs ADD COLUMN business_id bigint NOT NULL;
CREATE INDEX jobs_by_business ON jobs (business_id, created_at DESC);
CREATE INDEX jobs_by_business_state ON jobs (business_id, state, updated_at DESC);
