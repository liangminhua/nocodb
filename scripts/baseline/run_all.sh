#!/usr/bin/env bash
# Baseline orchestrator. Run from the repo root:
#   bash scripts/baseline/run_all.sh all
#   bash scripts/baseline/run_all.sh seed
#   bash scripts/baseline/run_all.sh contract
#   bash scripts/baseline/run_all.sh sdk
#   bash scripts/baseline/run_all.sh perf
#
# Assumes a backend is already listening on $NC_BASE_URL (default :8080).
# Use scripts/baseline/start_backend.sh to start one with the perf env.
set -euo pipefail

cd "$(dirname "$0")/../.."
# shellcheck disable=SC1091
source scripts/baseline/env.sh

STEP="${1:-all}"

case "$STEP" in
  seed)     node scripts/baseline/00_seed.mjs ;;
  contract) node scripts/baseline/01_openapi.mjs && node scripts/baseline/02_golden.mjs ;;
  sdk)      bash scripts/baseline/04_sdk_checks.sh ;;
  perf)     node scripts/baseline/03_bench.mjs
            node scripts/baseline/05_perf_log_summary.mjs ;;
  all)      node scripts/baseline/00_seed.mjs
            node scripts/baseline/01_openapi.mjs
            node scripts/baseline/02_golden.mjs
            bash scripts/baseline/04_sdk_checks.sh || true
            node scripts/baseline/03_bench.mjs
            node scripts/baseline/05_perf_log_summary.mjs ;;
  *) echo "usage: $0 [seed|contract|sdk|perf|all]" >&2; exit 2 ;;
esac
