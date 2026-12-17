#!/bin/sh
set -eu
: "${INTERNAL_N8N_SECRET:?missing internal secret}"
: "${BACKEND_URL:?missing API URL}"
: "${N8N_ENCRYPTION_KEY:?missing encryption key}"
case "$BACKEND_URL" in
  https://*) ;;
  http://relaywa:3000) [ "${RELAYWA_ALLOW_PRIVATE_HTTP:-false}" = true ] || exit 1 ;;
  *) echo "BACKEND_URL must use HTTPS (or explicit local Compose relaywa)" >&2; exit 1 ;;
esac
# The repository owns this workflow. Import and publish on every content change.
workflow=/workflows/multi-tenant-gowa-n8n.json
marker=/home/node/.n8n/.relaywa-workflow-sha256
digest=$(sha256sum "$workflow" | cut -d " " -f 1)
if [ "$(cat "$marker" 2>/dev/null || true)" != "$digest" ]; then
  n8n import:workflow --input="$workflow"
  n8n publish:workflow --id=RelayWAGowaInbound
  printf "%s\n" "$digest" > "$marker.tmp"
  mv "$marker.tmp" "$marker"
fi
exec n8n start
