-- Demos, lab experiments and sample data are not a business's real work. The key says
-- which they are, so the engine's log needs no change and old jobs are marked too.
ALTER TABLE jobs ADD COLUMN test boolean NOT NULL
  GENERATED ALWAYS AS (key ~ '^(u0:sample-|(b[0-9]+)?u[0-9]+:(lab|play)-)') STORED;
