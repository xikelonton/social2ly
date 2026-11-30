#!/usr/bin/env bash
# Post-deploy smoke test. Read-only: never creates data and never publishes anything.
#   ./scripts/smoke-test.sh [base_url]     (default http://127.0.0.1:${HUB_HTTP_PORT:-8080})
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -z "${HUB_HTTP_PORT:-}" ] && [ -f .env ]; then
  HUB_HTTP_PORT="$(grep -E '^HUB_HTTP_PORT=' .env | head -1 | cut -d= -f2 | cut -d' ' -f1)"
fi
BASE="${1:-http://127.0.0.1:${HUB_HTTP_PORT:-8080}}"
fail=0
check() {  # name, expected_status, url
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$3" || true)"
  if [ "$code" = "$2" ]; then echo "PASS $1 ($code)"; else echo "FAIL $1 expected $2 got $code"; fail=1; fi
}
check "web index"            200 "$BASE/"
check "health live"          200 "$BASE/health/live"
check "health ready (db+redis)" 200 "$BASE/health/ready"
check "auth required"        401 "$BASE/api/v1/me"
check "openapi"              200 "$BASE/api/v1/openapi.json"
check "unknown route 404"    404 "$BASE/api/v1/does-not-exist"
if command -v docker >/dev/null && [ -f compose.yaml ]; then
  if docker compose ps --status running --services 2>/dev/null | grep -qx beat; then
    n="$(docker compose ps --status running --services | grep -cx beat)"
    [ "$n" = "1" ] && echo "PASS single beat instance" || { echo "FAIL beat instances: $n"; fail=1; }
  fi
fi
exit $fail
