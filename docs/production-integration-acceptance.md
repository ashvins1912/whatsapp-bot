# Production integration acceptance: GOWA v10.5 / n8n / RelayWA
## Deployment contract
GOWA -> signed ingress `POST /api/webhooks/gowa/inbound` -> published n8n workflow `POST /webhook/relaywa-managed-gowa-inbound` -> authenticated API `POST /api/internal/n8n/process-and-send` -> GOWA `POST /send/message` -> PostgreSQL provider acknowledgement ledger.

GOWA v10.5 signs exact raw bytes, plus timestamp and body. The API verifies both signatures and a 300-second freshness window before normalizing the event. It ignores self, group, non-message, unsupported media and inconsistent direct-address events; only direct text messages qualify. Complete direct LID JIDs are preserved without treating their numeric user part as a telephone number. The n8n workflow explicitly forwards the caller's shared internal header rather than injecting a privileged secret into unauthenticated requests. All API transport URLs are operator-controlled configuration. The API records SENT only after GOWA returns SUCCESS and a nonempty provider message ID; this proves API acknowledgement, not handset delivery.

| Setting | Compose | Render |
|---|---|---|
| WHATSAPP_WEBHOOK (GOWA) | http://relaywa:3000/api/webhooks/gowa/inbound | https://YOUR-API-HOST/api/webhooks/gowa/inbound |
| WHATSAPP_WEBHOOK_SECRET (GOWA + API) | Same generated unique secret | Shared relaywa-gowa-signing env group |
| WHATSAPP_WEBHOOK_EVENTS | message | message |
| WHATSAPP_WEBHOOK_INCLUDE_OUTGOING | false | false |
| N8N_INBOUND_URL (API) | http://n8n:5678/webhook/relaywa-managed-gowa-inbound | http://RENDER-N8N-PRIVATE-HOST:5678/webhook/relaywa-managed-gowa-inbound (actual private host) |
| BACKEND_URL (n8n) | http://relaywa:3000, with explicit private-HTTP flag | https://YOUR-API-HOST |
| INTERNAL_N8N_SECRET (API) | unique shared secret | relaywa-internal env group |
| N8N_ENCRYPTION_KEY | stable generated secret | generated persistent value |
| GOWA_BASE_URL (API) | http://gowa:3000 | HTTPS private TLS proxy URL with CA and matching SPKI pins |
| GOWA_BASIC_AUTH (API) | same as GOWA APP_BASIC_AUTH | service env reference |

The JSON is repository-managed and imported/published when its SHA-256 changes, including on already initialized n8n volumes. Back up n8n before upgrade; local edits to this workflow will be overwritten when its repository JSON changes. Keep the editor and private webhook service off the public internet. Preserve per-device pairing storage. Check each GOWA device's webhook override: remove an obsolete override or use the same ingress and signing secret. The private n8n hop uses the private network rather than public exposure; end-to-end TLS for that hop remains a separate infrastructure gate.

## Mandatory validation
- `node --test server/gowaWebhook.test.mjs` validates the actual JSON graph, expression field mapping, routes, signing headers, replay window, filtered events, send acknowledgement, and configuration alignment.
- `npx tsx --test server/gowaClient.test.ts` validates QR stability, pairing, send contract and explicit disconnected status.
- CI builds the API, n8n, GOWA and TLS proxy images. `scripts/test-n8n-runtime.sh` runs an isolated network with actual API, n8n and PostgreSQL containers and a synthetic GOWA send server; also starts the real GOWA image for authenticated read-only API checks. The script checks old-schema migration, signed ingress, unauthorized requests, unsupported events, successful send, duplicate delivery, failed acknowledgement, quota, encrypted payloads, correct ledger and restart persistence. It is not a real WhatsApp integration test.
- `scripts/production-smoke.sh` checks deployed HTTPS, DB TLS, CORS, and unauthorized rejection. Run it against the actual staging deployment.

## Production go/no-go matrix
| Gate | Evidence required |
|---|---|
| Workflow JSON | All contract tests green |
| n8n production runtime | CI isolated runtime gate + actual deployed workflow published and healthy |
| GOWA version/API/auth | Real GOWA image startup and authenticated API test; staging device status connected |
| Inbound signature and replay | Valid actual webhook, unsigned/tampered/stale rejection |
| Tenant isolation and quota | Actual PostgreSQL fixture test; staging device/user scoped correctly |
| Outbound send | Provider message ID, ledger SENT, and one visible reply on authorized test handset |
| Actual WhatsApp receive | A test contact sends a unique marker to the paired staging account; record message ID and time from provider |
| Failure recovery | No duplicate sends/false SENT; REVIEW reconciliation with provider evidence |
| Release packaging | CI green, immutable image/dependency locks, vulnerability review |
| Deployment | Render deployment succeeded, configuration and TLS checked, rollback rehearsed |

## Live test procedure (requires an authorized paired staging account)
1. Configure the exact deployment URLs and secrets above in the deployment secret store. Never paste secrets into issue reports or logs.
2. Confirm n8n published the workflow and GOWA device status is connected. Ensure a test bot has remaining quota and a deterministic welcome/keyword reply.
3. Using only an authorized test contact, send a unique marker to the paired account. Record the inbound ID, n8n execution outcome, provider send ID and verify the reply on the handset. Do not send to unrelated recipients.
4. Verify the PostgreSQL ledger has one SENT row for that device/message, a provider ID and encrypted payloads, one outbound SENT record and one quota increment. A replay must not produce another reply or quota increment.
5. Confirm invalid signatures, group/self events and unavailable provider do not send. Use disposable fixtures for fault injection, never a production tenant.
6. Record the exact PR commit, CI run, image digests and Render deployment IDs. Mark live receive/send **PASS** only after actual handset evidence.

## Remaining limitations
The delivery ledger is not an atomic transactional outbox; an optional PostgreSQL inbound-job worker is now available. REVIEW requires operator reconciliation; no automatic resend on ambiguous outcomes. Existing legacy idempotency-cache entries may still contain plaintext and need a controlled retention/migration procedure. Other outbound channels/follow-up paths need their own confirmed-send and recovery review. Mutable base images and npm installation remain release gates until digest and dependency locks are verified. Do not confuse synthetic CI or a valid JSON file with live WhatsApp certification.

## Local auto-reply troubleshooting
Rebuild the current branch (`docker compose up -d --build`) after setting the signing secret and existing stable n8n encryption key in your local environment. Never delete pairing, PostgreSQL or n8n volumes to troubleshoot. Run `bash scripts/local-integration-check.sh YOUR_GOWA_DEVICE_ID` for read-only readiness, signing, GOWA authentication, bot status, quota, webhook override and recent ledger evidence. The diagnostic does not send messages. For testing, turn the intended bot on, save a keyword rule (e.g. pricing), then send mixed-case and deliberate typo messages from a separate authorized contact to the paired account. Verify one actual handset reply for each unique inbound ID.

The matcher uses Unicode normalization, token/phrase boundaries, edit-distance and character n-gram overlap, Jaro-Winkler, phonetic and intent evidence. Ambiguous fuzzy matches abstain rather than choose an arbitrary reply. Active WhatsApp bots with eligible quota now send a generic acknowledgement for unmatched direct text or an ambiguous keyword if no configured welcome or AI route applies; this uses one reply of the existing quota, not a paid AI feature. The client's WhatsApp dry-run reflects this policy. Inactive bots, missing devices, exceeded quota, self messages and groups are still excluded. Direct LID addresses are passed as complete JIDs, never stripped into phone numbers. The tenant-authenticated `GET /api/devices/:deviceId/inbound-deliveries` endpoint returns bot status, quota and recent delivery metadata; no message text or credentials.

See [architecture acceptance matrix](architecture/ACCEPTANCE.md) for the new job, tenant database and observability controls.
