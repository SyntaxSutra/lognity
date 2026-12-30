# Recovery

## What the engine does by itself

At every start:

1. Take the lock on the data folder. A second engine stops here.
2. Load `snapshot.json`, if there is one and its checksum is right.
3. Read the log records after it. If the last record is incomplete, cut it off.
4. `fsync` what was read. After a kill it may exist only in the kernel's memory.
5. Turn each `RUNNING` or `RECONCILING` job into `UNKNOWN` (event `RECOVERED`).
6. Start the workers. They ask the provider about each `UNKNOWN` job.

`GET /healthz` reports how many records were read, how many bytes were cut off, how
many payments were interrupted, and how long it took. The dashboard shows the same.

Docker Compose and `tools/run_local.sh` restart the engine when it exits.

## When a person is needed

**The engine will not start and says the log is damaged.** It found damage that a
crash cannot cause, so it does not guess.

1. Stop the engine. Copy the whole data folder before you change anything.
2. See where the damage is: `./build/wal_dump <data folder>/wal-<number>.log`
3. Restore a backup: `tools/backup.sh restore <backup>`.
4. For refunds newer than the backup, compare with the provider's ledger. Do not send
   them again with new keys.

**The disk is full.** New refunds are refused with HTTP 507 when less than 100 MB is
free (`LOGNITY_MIN_FREE_MB`), so running refunds can still finish. Free some space.
If the disk did fill up, the engine stopped, and it continues after the restart.

**A refund is in the dead letter queue.** Read its last error and fix the cause, then
press Retry. The key stays the same. If money may have moved, the engine asks first.

**PostgreSQL lost the copy, or it looks wrong.** An admin can press Rebuild in
Settings, or run `npm run rebuild-copy` in `api/`. It shows a fingerprint of the
events before and after. Accounts and the audit log are not in the engine's log, so
back up PostgreSQL for those.

## Backups

`tools/backup.sh` saves everything while Lognity runs, and restores it. How to use it is in
[deploy.md](../guides/deploy.md#backups). Why it can work without stopping:

- The log only grows. A copy that is made in the middle of a write ends in half a record, and
  the engine already knows how to drop that.
- The database is saved first, then the engine, then the payment side. So the engine always
  knows more than the database, which catches up by itself.
- After a restore the engine gives out the same event numbers a second time. So the log gets a
  new name, and webhook messages get new IDs and a higher `sequence`. Otherwise other apps
  would throw them away as old.

`tests/restore_check.mjs` proves it: it sends jobs during a backup, sends more, restores, and
sends all of them again. On 25 December 2026, 116 of 282 jobs were newer than the backup.
Afterwards all 282 were done, and the ledger showed each one paid one time.
