#!/bin/bash
# The Ubuntu half of online.ps1: its own PostgreSQL, engine and payment simulator, apart from
# the ones of start.ps1. Usage: online.sh run <name> | save <name> <folder>
set -u
ACTION=$1 NAME=$2 HERE=$PWD R=$HOME/onceonly-tools/root H=$HOME/lognity-$2
password=$(sed -n 's/^POSTGRES_PASSWORD=//p' "$NAME.env")
[ ${#password} -ge 32 ] || { echo "$NAME.env has no database password"; exit 1; }
bin=$(ls -d "$R"/usr/lib/postgresql/*/bin)
pg() { local tool=$1; shift; LD_LIBRARY_PATH=$R/usr/lib/x86_64-linux-gnu "$bin/$tool" "$@"; }
export PGHOST=127.0.0.1 PGPORT=55433 PGUSER=lognity PGPASSWORD=$password PGDATABASE=lognity
umask 077

if [ "$ACTION" = save ]; then
  tools=$(mktemp -d); trap 'rm -r "$tools"' EXIT
  for tool in psql pg_dump pg_restore; do
    printf '#!/bin/bash\nLD_LIBRARY_PATH=%s exec %s/%s "$@"\n' "$R/usr/lib/x86_64-linux-gnu" "$bin" $tool > "$tools/$tool"
    chmod +x "$tools/$tool"
  done
  PATH=$tools:$PATH LOGNITY_DATA_DIR=$H/data bash ../tools/backup.sh save "$3"
  exit
fi

pids='' db=''
# shellcheck disable=SC2086 # several numbers
stop() { kill $pids 2>/dev/null; [ -n "$db" ] && kill -INT $db 2>/dev/null; wait; }
trap 'stop; exit 0' INT TERM HUP
mkdir -p "$H/data" "$H/bin"
if [ ! -e "$H/pg/PG_VERSION" ]; then
  pg initdb -D "$H/pg" -U lognity --auth=scram-sha-256 --pwfile=<(echo "$password") -E UTF8 --locale=C.UTF-8 > /dev/null || exit 1
fi
LD_LIBRARY_PATH=$R/usr/lib/x86_64-linux-gnu "$bin/postgres" -D "$H/pg" -p 55433 -c listen_addresses=127.0.0.1 -c unix_socket_directories= &
db=$!
for _ in $(seq 120); do pg pg_isready -q && break; sleep 0.5; done
[ "$(pg psql -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = 'lognity'")" = 1 ] || pg createdb lognity || { stop; exit 1; }
unset PGPASSWORD
# Its own copy of the programs, so that building something new does not change what is online.
[ -e "$H/bin/lognity-engine" ] || cp "$HOME"/lognity-build/rel/lognity-{engine,provider} "$H/bin/"
cp ../tools/run_local.sh "$H/"
cd "$H" || exit 1
LOGNITY_DEMO=0 LOGNITY_PORT=7011 PROVIDER_PORT=7012 "$HOME/onceonly-tools/run" bash run_local.sh bin data &
pids=$!
# The window that started this holds the pipe open. When it closes, stop too.
cat > /dev/null
stop
