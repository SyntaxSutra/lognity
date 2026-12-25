#!/bin/bash
# The Ubuntu half of backup.ps1. Usage: backup.sh save <folder> | restore <backup>
R=$HOME/onceonly-tools/root
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
bin=$(mktemp -d) db=''
trap '[ -n "$db" ] && kill -INT $db && wait $db; rm -r "$bin"' EXIT
for tool in postgres pg_isready psql pg_dump pg_restore; do # these need their own libraries, the rest must not get them
  printf '#!/bin/bash\nLD_LIBRARY_PATH=%s exec %s/%s "$@"\n' "$R/usr/lib/x86_64-linux-gnu" "$(ls -d "$R"/usr/lib/postgresql/*/bin)" $tool > "$bin/$tool"
  chmod +x "$bin/$tool"
done
export PATH=$bin:$PATH PGHOST=127.0.0.1 PGPORT=55432 PGUSER=onceonly PGDATABASE=lognity_live LOGNITY_DATA_DIR=$HOME/lognity-build/live-data
if [ "$1" = restore ] && up 7001; then echo "Close the Lognity window first."; exit 1; fi
if ! up 55432; then # Lognity is closed, so PostgreSQL is too
  postgres -D "$HOME/onceonly-build/pg" -p 55432 -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp > /dev/null 2>&1 &
  db=$!
  for _ in $(seq 240); do pg_isready -q && break; sleep 0.5; done
fi
bash ../tools/backup.sh "$@"
