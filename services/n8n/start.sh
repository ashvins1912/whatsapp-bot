#!/bin/sh
set -eu
: "${INTERNAL_N8N_SECRET:?missing internal secret}"
: "${GOWA_WEBHOOK_SECRET:?missing webhook secret}"
: "${BACKEND_URL:?missing API URL}"
: "${N8N_ENCRYPTION_KEY:?missing encryption key}"
case "$BACKEND_URL" in https://*) ;; *) echo "BACKEND_URL must use HTTPS" >&2; exit 1;; esac
# Import and activate once per persistent volume; subsequent restarts preserve operator changes.
marker=/home/node/.n8n/.relaywa-workflow-v1
if [ ! -f "$marker" ]; then
  n8n import:workflow --input=/workflows/multi-tenant-gowa-n8n.json
  n8n publish:workflow --id=RelayWAGowaInbound
  touch "$marker"
fi
exec n8n start
