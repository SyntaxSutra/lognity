-- A second step at the login: a code from an app on the phone. The app's key is derived from
-- LOGNITY_SECRET and this random text, so a stolen database alone cannot make codes.
ALTER TABLE users ADD COLUMN second_nonce text;               -- set while it is on, or being set up
ALTER TABLE users ADD COLUMN second_on boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN second_last bigint NOT NULL DEFAULT 0; -- each code works once
ALTER TABLE users ADD COLUMN second_wrong integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN second_wrong_since timestamptz;
CREATE TABLE recovery_codes (
  code_hash bytea PRIMARY KEY,
  user_id   bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE
);
CREATE INDEX recovery_codes_by_user ON recovery_codes (user_id);
-- Somebody who has shown the password, but not the code yet.
CREATE TABLE login_steps (
  token_hash bytea PRIMARY KEY,
  user_id    bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
-- A link that a person handed over also ends the second step, for a lost phone. One that
-- anybody can ask for by email must not.
ALTER TABLE invites ADD COLUMN ends_second boolean NOT NULL DEFAULT true;
