FROM ghcr.io/n8n-io/n8n:latest

ENV N8N_DISABLE_UI=true \
    N8N_PUBLIC_API_DISABLED=true \
    N8N_PUBLIC_API_SWAGGERUI_DISABLED=true \
    N8N_TEMPLATES_ENABLED=false \
    N8N_PERSONALIZATION_ENABLED=false \
    N8N_DIAGNOSTICS_ENABLED=false \
    N8N_VERSION_NOTIFICATIONS_ENABLED=false \
    N8N_HIRING_BANNER_ENABLED=false \
    N8N_METRICS=false \
    EXECUTIONS_DATA_SAVE_ON_SUCCESS=none \
    EXECUTIONS_DATA_SAVE_ON_ERROR=none \
    EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS=false \
    EXECUTIONS_DATA_PRUNE=true \
    EXECUTIONS_DATA_MAX_AGE=24 \
    NODE_OPTIONS=--max-old-space-size=384

COPY --chown=node:node n8n/multi-tenant-gowa-n8n.json /workflows/multi-tenant-gowa-n8n.json
COPY --chown=node:node services/n8n/start.sh /opt/relaywa-start.sh
COPY --chown=node:node services/n8n/resolve-encryption-key.mjs /opt/relaywa-resolve-encryption-key.mjs
EXPOSE 5678
ENTRYPOINT ["tini","--","/bin/sh","/opt/relaywa-start.sh"]
