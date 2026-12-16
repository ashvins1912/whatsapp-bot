#!/usr/bin/env bash
set -euo pipefail
: "${API_URL:?set staging API URL}"
: "${UI_URL:?set staging UI URL}"
: "${UI_ORIGIN:?set staging UI origin}"
case "$API_URL" in https://*) ;; *) exit 1;; esac
case "$UI_URL" in https://*) ;; *) exit 1;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl --fail --silent --show-error --max-time 20 "$API_URL/api/health" > "$tmp/health"
python3 - "$tmp/health" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
assert d['ok'] is True and d['db']=='postgres' and d['db_ssl'] is True,d
PY
curl --fail --silent --show-error --max-time 20 "$UI_URL/" > "$tmp/ui"
test -s "$tmp/ui"
curl --fail --silent --show-error --max-time 20 -D "$tmp/headers" -o /dev/null -X OPTIONS "$API_URL/api/health" -H "Origin: $UI_ORIGIN" -H 'Access-Control-Request-Method: GET'
grep -iFx "Access-Control-Allow-Origin: $UI_ORIGIN" <(tr -d '\r' < "$tmp/headers")
code=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' -X POST "$API_URL/api/internal/n8n/process-and-send" -H 'Content-Type: application/json' -d '{}')
case "$code" in 401|403) ;; *) echo "Unexpected unauthenticated status: $code" >&2; exit 1;; esac
echo 'Staging smoke checks passed (no WhatsApp messages sent).'
