#!/bin/bash
# Runs the provider and the engine without Docker, and restarts the engine when
# it dies. Needs a finished build: cmake -B build && cmake --build build
# Usage: tools/run_local.sh [build folder] [data folder]
set -u
BUILD=${1:-build}
DATA=${2:-data}
export LOGNITY_DEMO=${LOGNITY_DEMO:-1}
provider=
if [ "${LOGNITY_SIMULATOR:-1}" = 1 ]; then # 0: something else answers on the provider's port
  PROVIDER_DATA_DIR=$DATA/provider "$BUILD/lognity-provider" &
  provider=$!
fi
engine=
trap 'kill $engine $provider 2>/dev/null; wait; exit 0' INT TERM
while true; do
  LOGNITY_DATA_DIR=$DATA/engine "$BUILD/lognity-engine" &
  engine=$!
  wait $engine
  echo "engine exited with code $?, restarting in 2 seconds"
  sleep 2
done
