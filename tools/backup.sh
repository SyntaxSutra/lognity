#!/bin/bash
# Saves everything Lognity knows, and puts it back.
#
#   tools/backup.sh save [folder]        while Lognity runs (default folder: backups)
#   tools/backup.sh restore <backup>     stops Lognity and starts it again
#
# KEEP=14 deletes all but the newest 14 backups after saving. Restoring deletes nothing:
# what was there before is moved aside, and the last lines say where to.
#
# It uses Docker Compose. Without Docker, set LOGNITY_DATA_DIR (it holds engine/ and
# provider/) and PGHOST, PGPORT, PGUSER, PGDATABASE, and stop Lognity yourself to restore.
set -euo pipefail
umask 077 # a backup holds password hashes and orders
fail() { echo "backup.sh: $*" >&2; exit 1; }

if [ -n "${LOGNITY_DATA_DIR:-}" ]; then
  : "${PGDATABASE:?set PGDATABASE}"
  pg() { "$@"; }
  running() { (cd "$LOGNITY_DATA_DIR/$1" && sh -c "$2"); }
  stopped() { mkdir -p "$LOGNITY_DATA_DIR/$1" && running "$@"; }
  stop() { :; }
  start() { echo "Now start Lognity."; }
else
  PGDATABASE=lognity
  export MSYS_NO_PATHCONV=1 # or Git Bash on Windows turns /data into C:/Program Files/Git/data
  pg() { docker compose exec -T -e PGUSER=lognity -e PGDATABASE=lognity postgres "$@"; }
  running() { docker compose exec -T -w /data "$1" sh -c "$2"; }
  stopped() { docker compose run --rm -T --no-deps -w /data "$1" sh -c "$2"; }
  stop() { docker compose stop api engine provider && docker compose up -d --wait postgres; }
  start() { docker compose up -d; }
fi
sql() { pg psql -X -q -A -t -v ON_ERROR_STOP=1 "$@"; }

save() {
  local out=${1:-backups} name part
  name=$(date -u +%Y-%m-%dT%H-%M-%SZ)
  part=$out/$name.part
  [ -z "${KEEP:-}" ] || [ "$KEEP" -ge 1 ] 2>/dev/null || fail "KEEP must be a number from 1"
  mkdir -p "$out"
  [ ! -e "$out/$name" ] || fail "$out/$name is there already, try again in a second"
  mkdir "$part"
  # shellcheck disable=SC2064 # the name is wanted as it is now
  trap "rm -r '$part'; echo 'backup.sh: NOT saved' >&2" EXIT
  # The order matters. The engine must know at least as much as the database, and the
  # payment side at least as much as the engine. Then each can catch up with the next.
  pg pg_dump -Fc > "$part/db.dump"
  # The log only ever grows, so it can be copied while it is written. The list of files is
  # fixed first. If the last record is cut in half, the engine drops it, as after a crash.
  # shellcheck disable=SC2016 # sh inside the container reads this
  local pack='tar -cf - --warning=no-file-changed $(ls | grep -E "^(log_id|wal-[0-9]+\.log)$") || [ $? = 1 ]'
  running engine "$pack" > "$part/engine.tar"
  running provider "$pack" > "$part/provider.tar"

  pg pg_restore --list < "$part/db.dump" > /dev/null || fail "the copy of the database cannot be read"
  tar -t < "$part/engine.tar" | grep '^log_id$' > /dev/null || fail "the copy of the engine's log is not complete"
  tar -t < "$part/provider.tar" > /dev/null
  (cd "$part" && sha256sum db.dump engine.tar provider.tar > SHA256SUMS)
  mv "$part" "$out/$name"
  trap - EXIT
  echo "saved $out/$name ($(du -sh "$out/$name" | cut -f1))"

  if [ -n "${KEEP:-}" ]; then
    # Only folders with exactly the names that this script makes.
    find "$out" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | grep -xE '[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}Z' | sort -r | tail -n +"$((KEEP + 1))" |
      while read -r old; do rm -r "${out:?}/$old" && echo "deleted $out/$old"; done
  fi
}

restore() {
  local from=${1:-} now id old_db new_db
  [ -f "$from/SHA256SUMS" ] || fail "'$from' is not a backup"
  (cd "$from" && sha256sum --quiet -c SHA256SUMS) || fail "this backup is damaged, nothing was changed"
  trap 'echo "backup.sh: NOT restored. Nothing was deleted. Fix the problem and run it again." >&2' EXIT
  stop
  stopped engine 'exec 9>>LOCK && flock -n 9' || fail "the engine is still running, stop it first"
  [ "$(sql -d postgres -c "SELECT count(*) FROM pg_stat_activity WHERE datname = '$PGDATABASE'")" = 0 ] ||
    fail "something still uses the database, stop it first"

  now=$(date -u +%Y%m%d%H%M%S)
  old_db=${PGDATABASE}_before_$now new_db=${PGDATABASE}_restore_$now
  # The log gets a new name. Numbers after the backup are given out a second time, and
  # without a new name other apps would take the new messages for old ones.
  id=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')

  # First everything that can fail, next to the old data.
  sql -d postgres -c "CREATE DATABASE \"$new_db\""
  pg pg_restore --no-owner --exit-on-error --single-transaction -d "$new_db" < "$from/db.dump"
  # A backup from an older version may not have this column yet.
  sql -d "$new_db" -c "ALTER TABLE webhook_cursor ADD COLUMN IF NOT EXISTS base bigint NOT NULL DEFAULT 0" 2> /dev/null
  sql -d "$new_db" -c "INSERT INTO webhook_cursor (log_id, seq, base)
    SELECT '$id', c.seq, c.base + 1000000000 FROM webhook_cursor c JOIN copy_state USING (log_id)"
  stopped engine "mkdir restore-$now && tar -xf - -C restore-$now && printf %s $id > restore-$now/log_id" < "$from/engine.tar"

  # Then the switch. It only renames.
  stopped engine "mkdir before-$now && for f in log_id snapshot.json wal-*.log; do [ ! -e \$f ] || mv \$f before-$now/; done && mv restore-$now/* . && rmdir restore-$now && sync"
  sql -d postgres -c "ALTER DATABASE \"$PGDATABASE\" RENAME TO \"$old_db\"; ALTER DATABASE \"$new_db\" RENAME TO \"$PGDATABASE\""
  # A real payment company does not forget either. So its side is filled only when it is empty.
  if stopped provider '! ls wal-*.log >/dev/null 2>&1'; then stopped provider 'tar -xf -' < "$from/provider.tar"; fi

  trap - EXIT
  start
  echo "restored $from"
  echo "What was there before is in the database $old_db and in the engine's folder before-$now."
}

case ${1:-} in
  save) save "${2:-}" ;;
  restore) restore "${2:-}" ;;
  *) sed -n '2,12s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
