# Optional offline voice on Render

The existing Render blueprint does not provision an additional paid service.
Only enable this extension if you intend to run the voice sidecar on Render.
The local Compose profile remains the preferred offline deployment: its voice
network is internal only. Render's private network prevents public ingress to a
private service, but does not itself enforce network-egress isolation. The
recognizer implementation does not make external calls at runtime.

## Deployment configuration (not executed)

Use Render's same-region private service, not a public web service.
The existing blueprint sets region singapore. Use a compute instance with at
least 1 GiB available for both models and test actual RSS/latency; legacy Standard
is a starting point, not a resource guarantee.

1. Create a **Private Service** linked to this repository and the approved release
   branch, Docker runtime, root build context, Dockerfile
   `./services/voice/Dockerfile`. The image binds port 8090; no disk is needed.
2. Generate a unique high-entropy value using `openssl rand -hex 32`. Set it as
   `VOICE_INTERNAL_SECRET` on both the private service and RelayWA API
   (prefer a separate environment group). Never commit or log the value.
3. From the voice service's Internal connection address, configure the API's
   `VOICE_URL=http://<internal-host>:8090/recognize`. Do not use public hostnames.
   Initially leave voice disabled. Confirm sidecar health from the API instance,
   then set `VOICE_ENABLED=true` on the API and redeploy it.
4. GOWA retains signature, private TLS transport, static media authentication and
   the existing webhook path. The blueprint aligns GOWA's 40-second webhook
   timeout and media download flags with Compose.
5. Run the same authorized staging handset acceptance, verify quota and provider
   delivery IDs and monitor resource use. Do not enable a live production tenant
   before all gates have passed. To roll back, set `VOICE_ENABLED=false` on API;
   text messaging stays enabled. Do not delete GOWA or n8n data disks.

Reference: https://render.com/docs/private-services and
https://render.com/docs/private-network. This document describes configuration,
not evidence of a provisioned service or Render runtime verification.
