# Baseline harness environment. Source this before any command:
#   source scripts/baseline/env.sh
# Pins Node 24.22.1 (repo .npmrc use-node-version) and pnpm 10.18.3 (repo requires >=10.16).
export NODE24_HOME=/workspace/tools/node-v24.22.1-linux-x64
export PATH="$NODE24_HOME/bin:$PATH"
export PNPM_HOME="${PNPM_HOME:-/workspace/tools/pnpm-home}"
export PATH="$PNPM_HOME:$PATH"
export NC_DISABLE_TELE=true
export CI=true
# Keep benchmark artifacts inside the workspace: /tmp is not reproducible.
export NC_BASELINE_OUT="${NC_BASELINE_OUT:-$PWD/baselines}"
export NC_PROBE_FILE="${NC_PROBE_FILE:-$NC_BASELINE_OUT/perf/knex-probe.json}"
export NC_BACKEND_LOG="${NC_BACKEND_LOG:-$NC_BASELINE_OUT/perf/backend.log}"
mkdir -p "$NC_BASELINE_OUT/perf"
