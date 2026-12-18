FROM nodered/node-red:4.1.20-22-minimal

ENV NODE_OPTIONS=--max-old-space-size=192 \
    FLOWS=flows.json \
    NODE_RED_ENABLE_PROJECTS=false \
    TZ=UTC

COPY --chown=node-red:node-red services/nodered/settings.js /data/settings.js
COPY --chown=node-red:node-red services/nodered/flows.json /data/flows.json

EXPOSE 1880
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||1880)+'/healthz/readiness').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
