-- A job is a refund, a payment, an order or a message.
ALTER TABLE reservations ADD COLUMN type text NOT NULL DEFAULT 'refund'; -- until now there were only refunds

-- The copy gets a new column. Empty it, and the API fills it again from the log.
TRUNCATE events, jobs, copy_state;
ALTER TABLE jobs ADD COLUMN type text NOT NULL;
