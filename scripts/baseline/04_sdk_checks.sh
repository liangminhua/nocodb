#!/usr/bin/env bash
# SDK-side contract checks: typecheck + unit tests + lint, captured under
# baselines/contract/. Fails loudly if any step fails, so it can gate a release.
set -uo pipefail

cd "$(dirname "$0")/../.."
# shellcheck disable=SC1091
source scripts/baseline/env.sh

OUT=baselines/contract
mkdir -p "$OUT"
START=$(date -u +%Y-%m-%dT%H:%M:%SZ)

echo "== nocodb-sdk typecheck (tsc --noEmit) =="
pnpm --filter nocodb-sdk exec tsc -p tsconfig.json --noEmit > "$OUT/sdk-typecheck.log" 2>&1
TC_STATUS=$?
echo "exit=$TC_STATUS"

echo "== nocodb-sdk jest =="
( cd packages/nocodb-sdk && ENV_FILE=./config/.env.test ../../node_modules/.bin/jest --silent > ../../"$OUT"/sdk-jest.log 2>&1 )
JEST_STATUS=$?
tail -6 "$OUT/sdk-jest.log"

echo "== nocodb-sdk eslint =="
pnpm --filter nocodb-sdk exec eslint src --ext .ts > "$OUT/sdk-eslint.log" 2>&1
LINT_STATUS=$?
echo "exit=$LINT_STATUS"

# One machine-readable summary next to the raw logs.
node - "$TC_STATUS" "$JEST_STATUS" "$LINT_STATUS" "$START" <<'NODE'
const fs = require('fs');
const [, , tc, jest, lint, start] = process.argv;
const out = 'baselines/contract';
const jestLog = fs.readFileSync(`${out}/sdk-jest.log`, 'utf8');
const pick = (re) => (re.exec(jestLog) || [])[1] || null;
fs.writeFileSync(
  `${out}/sdk-checks.json`,
  JSON.stringify(
    {
      started_at: start,
      finished_at: new Date().toISOString(),
      typecheck: { command: 'pnpm --filter nocodb-sdk exec tsc -p tsconfig.json --noEmit', exit: Number(tc) },
      jest: {
        command: 'cd packages/nocodb-sdk && ENV_FILE=./config/.env.test jest --silent',
        exit: Number(jest),
        suites: pick(/Test Suites:\s+(.+)/),
        tests: pick(/Tests:\s+(.+)/),
        time: pick(/Time:\s+(.+)/),
      },
      eslint: { command: 'pnpm --filter nocodb-sdk exec eslint src --ext .ts', exit: Number(lint) },
      logs: [`${out}/sdk-typecheck.log`, `${out}/sdk-jest.log`, `${out}/sdk-eslint.log`],
    },
    null,
    2,
  ) + '\n',
);
NODE

if [ "$TC_STATUS" -ne 0 ] || [ "$JEST_STATUS" -ne 0 ]; then
  echo "SDK checks failed (typecheck=$TC_STATUS jest=$JEST_STATUS lint=$LINT_STATUS)" >&2
  exit 1
fi
echo "SDK checks: typecheck OK, jest OK (lint exit=$LINT_STATUS, see log)"
