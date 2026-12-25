#!/bin/bash
# Prepares a server: writes .env with fresh secrets. Usage: tools/setup.sh lognity.example.com
set -euo pipefail
domain=${1:-}
[[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { echo "Usage: tools/setup.sh <domain>, such as lognity.example.com" >&2; exit 2; }
cd "$(dirname "$0")/.."
[ ! -e .env ] || { echo ".env is there already. Keep it: other secrets would break the database login and every webhook signature." >&2; exit 1; }
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
code=$(secret)
umask 077 # only you can read it
cat > .env <<END
# Made by tools/setup.sh. Keep a copy in a safe place, NOT next to the backups.
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=docker-compose.yml:docker-compose.https.yml
DOMAIN=$domain
POSTGRES_PASSWORD=$(secret)
LOGNITY_SECRET=$(secret)
# Needed once, for the first account.
LOGNITY_SETUP_CODE=$code
# 0: no crash buttons and no sample data. The payment service is still the simulator.
LOGNITY_DEMO=0
END
echo "Wrote .env. Next: docker compose up -d --build"
echo "Then make the first account, which owns the server, here:"
echo "https://$domain/login#$code"
