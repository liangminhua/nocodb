#!/usr/bin/env bash
# Starts the backend the way the repo does (pnpm start:backend -> rspack watch:run)
# with the profiling facilities this baseline uses switched on:
#
#   ENABLE_PROFILER=perf-tripwires  slow request / slow query / N+1 tripwire logs
#   NC_PERF_LOG=true                StageTimer per-call breakdown (execAndParse: build/dbQuery/...)
#   NC_PERF_SLOW_REQUEST_MS / NC_PERF_SLOW_QUERY_MS / NC_PERF_QUERIES_PER_REQUEST
#                                   tripwire thresholds, lowered so every hot path reports
#   NC_PROFILE_OP=dataList:1        CPU profile (node inspector) of the first `dataList` op
#   NC_PROBE=1 + knex-probe preload query count + in-DB ms counters (see knex-probe.cjs)
#
# Logs: $NC_BACKEND_LOG   Query counters: $NC_PROBE_FILE.<pid>.<thread>
set -euo pipefail

cd "$(dirname "$0")/../.."
# shellcheck disable=SC1091
source scripts/baseline/env.sh

export PORT="${PORT:-8080}"
# NC_PROBE_FILE (env.sh) points inside baselines/perf; one file per pid+thread.
export NC_PROBE=1
export ENABLE_PROFILER="${ENABLE_PROFILER:-perf-tripwires}"
export NC_PERF_LOG="${NC_PERF_LOG:-true}"
export NC_PERF_SLOW_REQUEST_MS="${NC_PERF_SLOW_REQUEST_MS:-2000}"
export NC_PERF_SLOW_QUERY_MS="${NC_PERF_SLOW_QUERY_MS:-200}"
export NC_PERF_QUERIES_PER_REQUEST="${NC_PERF_QUERIES_PER_REQUEST:-100}"
export NC_PROFILE_DIR="${NC_PROFILE_DIR:-$PWD/baselines/perf/profiles}"
export NC_PROFILE_OP="${NC_PROFILE_OP:-}"
# The preload must be listed before the bundle loads knex.
export NODE_OPTIONS="${NODE_OPTIONS:-} --require $PWD/scripts/baseline/knex-probe.cjs"

echo "starting backend on :$PORT (log: $NC_BACKEND_LOG)"
pnpm start:backend 2>&1 | tee -a "$NC_BACKEND_LOG"
