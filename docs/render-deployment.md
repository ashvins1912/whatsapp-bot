# Render deployment

Create a Blueprint from render.yaml. Use the actual public API URL for APP_URL and VITE_API_BASE_URL and the actual UI origin for CORS_ALLOWED_ORIGINS. Configure PostgreSQL TLS, independent encryption/authentication secrets and the shared GOWA webhook signing key. Preserve original keys for existing volumes.

Set BACKEND_URL on n8n to the actual API HTTPS origin. Set WHATSAPP_WEBHOOK on GOWA to the API HTTPS origin plus `/api/webhooks/gowa/inbound`. Set N8N_INBOUND_URL on the API to the actual private n8n host plus `/webhook/relaywa-managed-gowa-inbound`. The managed n8n image imports and publishes its workflow automatically. Do not give GOWA a direct n8n webhook URL or expose n8n publicly. Redeploy both API and n8n together when changing the route. See [webhook recovery](n8n-webhook-recovery.md).

Verify TLS, health, login, QR pairing, message delivery, duplicate suppression and persistence before production. The local Compose setup remains available.
