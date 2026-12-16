FROM n8nio/n8n:latest
COPY --chown=node:node n8n/ /workflows/
COPY --chown=node:node services/n8n/start.sh /opt/relaywa-start.sh
EXPOSE 5678
ENTRYPOINT ["tini","--","/bin/sh","/opt/relaywa-start.sh"]
