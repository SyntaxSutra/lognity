#!/bin/bash
# Starts PostgreSQL, the engine, and the payment simulator or the Razorpay adapter.
# Usage: linux.sh demo|razorpay
MODE=$1 HERE=$PWD R=$HOME/onceonly-tools/root
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
pg() { local tool=$1; shift; LD_LIBRARY_PATH=$R/usr/lib/x86_64-linux-gnu "$(ls -d "$R"/usr/lib/postgresql/*/bin)/$tool" "$@"; }
pids='' db=''
# INT asks PostgreSQL to close at once and cleanly. TERM would wait for every open connection.
# shellcheck disable=SC2086 # several numbers
stop() { kill $pids 2>/dev/null; [ -n "$db" ] && kill -INT $db 2>/dev/null; wait; }
trap 'stop; exit 0' INT TERM HUP
if ! up 55432; then
  LD_LIBRARY_PATH=$R/usr/lib/x86_64-linux-gnu "$(ls -d "$R"/usr/lib/postgresql/*/bin)/postgres" \
    -D "$HOME/onceonly-build/pg" -p 55432 -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp &
  db=$!
fi
data=live-data
if [ "$MODE" = razorpay ]; then
  for _ in $(seq 240); do pg pg_isready -q -h 127.0.0.1 -p 55432 && break; sleep 0.5; done
  # Real refunds never share a database or a log with simulated ones.
  pg createdb -h 127.0.0.1 -p 55432 -U onceonly lognity_razorpay 2>&1 | grep -v "already exists"
  data=razorpay-data
  export LOGNITY_DEMO=0 LOGNITY_SIMULATOR=0 PROVIDER_TIMEOUT_MS=30000 LOGNITY_BACKOFF_BASE_MS=2000 LOGNITY_BACKOFF_CAP_MS=60000
  RAZORPAY_SETTINGS=$HERE/razorpay.env PYTHONDONTWRITEBYTECODE=1 python3 ../adapters/razorpay/adapter.py &
  pids="$pids $!"
fi
cp "$HERE/../tools/run_local.sh" "$HOME/lognity-build/run_local.sh"
cd "$HOME/lognity-build" || exit 1
"$HOME/onceonly-tools/run" bash run_local.sh rel "$data" &
pids="$pids $!"
# The window that started this holds the pipe open. When it closes, stop too.
cat > /dev/null
stop
