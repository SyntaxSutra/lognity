-- After a restore the engine gives out numbers a second time. The base is added to the
-- `sequence` of webhook messages, so the newest message keeps the highest number.
ALTER TABLE webhook_cursor ADD COLUMN IF NOT EXISTS base bigint NOT NULL DEFAULT 0;

-- The payment company's ledger is matched by key, because job numbers can come back too.
CREATE INDEX jobs_by_key ON jobs (key);
