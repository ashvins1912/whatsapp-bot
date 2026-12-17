#!/usr/bin/env bash
# CI only: fresh checkout, disposable project and synthetic credentials. Never use existing app volumes.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true || { echo "Run this isolated check in GitHub Actions"; exit 1; }
test ! -e .env || { echo "Fresh checkout required"; exit 1; }
python3 scripts/setup-local.py
project="relaywa-local-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
export COMPOSE_PROJECT_NAME="$project"
compose=(docker compose -p "$project")
cleanup(){
  rc=$?
  if [ "$rc" != 0 ]; then "${compose[@]}" ps; "${compose[@]}" logs --tail 40 postgres relaywa gowa n8n; fi
  "${compose[@]}" down -v --remove-orphans || true
  rm -f .env
}
trap cleanup EXIT
"${compose[@]}" up -d --build --wait --wait-timeout 240
# n8n container may be running before the imported workflow is ready.
for i in $(seq 1 90); do
  if curl -fsS http://127.0.0.1:5678/healthz/readiness >/dev/null; then break; fi
  sleep 2
done
curl -fsS http://127.0.0.1:5678/healthz/readiness >/dev/null
curl -fsS http://127.0.0.1:3000/ | grep -q '<div id="root">'
curl -fsS http://127.0.0.1:3000/api/health | python3 -c 'import json,sys; r=json.load(sys.stdin); assert r["ok"] and r["db"]=="postgres" and r["db_ssl"] is False and r["tenant_rls"] is True'
bash scripts/local-integration-check.sh
# The production workflow exists and cannot mint an internal credential for a public request.
code="$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{"gowa_device_id":"fixture","sender_phone":"15550000002","message_text":"price","message_id":"fixture"}' http://127.0.0.1:5678/webhook/relaywa-managed-gowa-inbound)"
test "$code" -ge 400 && test "$code" -ne 404
test -z "$("${compose[@]}" ps --services --status running | grep -x voice || true)"
echo "Fresh monolithic Docker Compose UI, API, PostgreSQL, GOWA and n8n startup passed with voice disabled."
