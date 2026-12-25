-- Signing in with Google or GitHub. Somebody who only does that has no password.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
CREATE TABLE identities (
  provider   text NOT NULL,
  subject    text NOT NULL, -- the provider's own ID for the person. Emails change, this does not
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject),
  UNIQUE (user_id, provider)
);
-- Trips to a provider that have not come back yet.
CREATE TABLE sign_ins (
  state_hash  bytea PRIMARY KEY,
  provider    text NOT NULL,
  verifier    text NOT NULL,
  user_id     bigint REFERENCES users (id) ON DELETE CASCADE, -- set: connect it to this account
  invite_hash bytea,
  expires_at  timestamptz NOT NULL
);
