#!/bin/sh
set -eu
: "${INTERNAL_N8N_SECRET:?missing internal secret}"
: "${BACKEND_URL:?missing API URL}"
# Command substitution captures the key without exposing it in service logs.
# Resolve before import/publish and exec so every child process uses the same key.
N8N_ENCRYPTION_KEY="$(node /opt/relaywa-resolve-encryption-key.mjs)"
export N8N_ENCRYPTION_KEY
case "$BACKEND_URL" in
  https://*) ;;
  http://relaywa:3000) [ "${RELAYWA_ALLOW_PRIVATE_HTTP:-false}" = true ] || exit 1 ;;
  *) echo "BACKEND_URL must use HTTPS (or explicit local Compose relaywa)" >&2; exit 1 ;;
esac
# Disable the editor UI, public REST API, Swagger, templates, and telemetry in production.
export N8N_DISABLE_UI=true
export N8N_PUBLIC_API_DISABLED=true
export N8N_PUBLIC_API_SWAGGERUI_DISABLED=true
export N8N_TEMPLATES_ENABLED=false
export N8N_PERSONALIZATION_ENABLED=false
export N8N_DIAGNOSTICS_ENABLED=false
export N8N_VERSION_NOTIFICATIONS_ENABLED=false
export N8N_HIRING_BANNER_ENABLED=false
export N8N_METRICS=false
export EXECUTIONS_DATA_SAVE_ON_SUCCESS=none
export EXECUTIONS_DATA_SAVE_ON_ERROR=none
export EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS=false
export EXECUTIONS_DATA_PRUNE=true
export EXECUTIONS_DATA_MAX_AGE=24
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=384}"

# The repository owns this workflow ID; never unpublish or delete another workflow.
workflow=/workflows/multi-tenant-gowa-n8n.json
marker=/home/node/.n8n/.relaywa-workflow-sha256
digest=$(sha256sum "$workflow" | cut -d " " -f 1)
need_sync=0
if [ "$(cat "$marker" 2>/dev/null || true)" != "$digest" ]; then
  need_sync=1
else
  active_ids="$(n8n list:workflow --active=true --onlyId || true)"
  if ! printf '%s\n' "$active_ids" | grep -Fxq RelayWAGowaInbound; then
    echo "RelayWA n8n: marker matched but RelayWAGowaInbound is missing or inactive; re-importing..."
    need_sync=1
  fi
fi

if [ "$need_sync" -eq 1 ]; then
  echo "RelayWA n8n: importing and publishing RelayWAGowaInbound..."
  # Unpublish the previous version before importing its replacement. The old
  # published webhook and draft are distinct in n8n 2.x.
  existing_ids="$(n8n list:workflow --onlyId)"
  if printf '%s\n' "$existing_ids" | grep -Fxq RelayWAGowaInbound; then
    n8n unpublish:workflow --id=RelayWAGowaInbound
  fi
  n8n import:workflow --input="$workflow"
  if ! n8n publish:workflow --id=RelayWAGowaInbound; then
    echo 'RelayWA n8n: managed workflow publication failed. Review the reserved POST relaywa-managed-gowa-inbound path for a conflicting workflow. No unrelated workflows or credentials were deleted.' >&2
    exit 1
  fi
  active_ids="$(n8n list:workflow --active=true --onlyId)"
  if ! printf '%s\n' "$active_ids" | grep -Fxq RelayWAGowaInbound; then
    echo 'RelayWA n8n: managed workflow is not published. Refusing to mark installation complete.' >&2
    exit 1
  fi
  printf "%s\n" "$digest" > "$marker.tmp"
  mv "$marker.tmp" "$marker"
  echo "RelayWA n8n: RelayWAGowaInbound is published and active."
else
  echo "RelayWA n8n: RelayWAGowaInbound already active and up to date."
fi
exec n8n start
