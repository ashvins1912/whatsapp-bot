# Managed n8n runtime

The managed image imports and publishes `/workflows/multi-tenant-gowa-n8n.json` by content hash. The workflow uses the reserved production path `/webhook/relaywa-managed-gowa-inbound`. Configure BACKEND_URL and INTERNAL_N8N_SECRET, keep n8n private, and configure GOWA to send signed webhooks to the RelayWA API ingress `/api/webhooks/gowa/inbound`. The API verifies the GOWA signature and forwards normalized events to the managed n8n workflow; n8n forwards the internal authentication header to RelayWA. Do not route GOWA directly to n8n.

For a persistent workflow publication conflict, see [webhook recovery](n8n-webhook-recovery.md). For key preservation see [encryption-key recovery](n8n-key-recovery.md). Rebuild the API and n8n together when upgrading the workflow route. The managed image preserves unrelated workflows and records the workflow digest only after successful publication.
