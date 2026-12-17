# RelayWA — self-hosted multi-tenant messaging automation

RelayWA combines a React/TypeScript dashboard, Express API, PostgreSQL, GOWA
(Go WhatsApp multi-device gateway), n8n and an optional offline Hindi/Indian
English speech service. WhatsApp uses a linked-device gateway, not the official
Meta Cloud API; operate only authorized accounts and verify provider compatibility.

![Architecture illustration](docs/images/architecture-diagram.jpg)

## Architecture and capability guide

- [Engineering architecture, component responsibilities and diagrams](docs/architecture/README.md)
- [Local runtime, durable jobs, observability and tenant isolation](docs/architecture/OPERATIONS.md)
- [Integration matrix and release evidence](docs/architecture/ACCEPTANCE.md)
- [Deployment guide](DEPLOYMENT.md), [Render deployment](docs/render-deployment.md)
- [GOWA/n8n delivery recovery](docs/delivery-recovery.md), [n8n key recovery](docs/n8n-key-recovery.md), [n8n webhook conflict recovery](docs/n8n-webhook-recovery.md), [GOWA pairing recovery](docs/gowa-pairing-recovery.md)
- [Message history, self-keyword testing and rich reply recovery](docs/message-reply-recovery.md)
- [Offline voice acceptance](docs/offline-voice-acceptance.md), [Render voice sidecar](docs/render-voice-service.md)
- [Production integration acceptance](docs/production-integration-acceptance.md), [Release gates](docs/release-gates.md)

## Quick start — local Docker Compose

1. Install Docker Engine/Desktop with Compose v2 and Python 3. From a fresh checkout:

    ```bash
    git clone https://github.com/ashvins1912/whatsapp-bot.git
    cd whatsapp-bot
    git switch feature/render-microservices-monorepo
    python3 scripts/setup-local.py
    docker compose up -d --build
    docker compose ps
    curl -fsS http://localhost:3000/api/health
    ```

2. On an existing installation, keep the original `.env`, database, GOWA pairing and n8n volumes. Use `git pull --ff-only` and `docker compose up -d --build`. The setup helper never replaces an existing environment, generates independent secrets on a fresh installation and leaves speech models disabled. If your existing volumes have lost their original environment, recover the original credentials before starting them.
3. Local Compose always connects to the bundled PostgreSQL on its private bridge with TLS disabled; external/Render databases use `DATABASE_URL` and configured TLS verification. Compose encodes special characters in the database credentials.
4. Check n8n readiness at `http://localhost:5678/healthz/readiness` and the [local runbook](docs/local-startup.md) if a service is unhealthy.

5. Open **http://localhost:3000**, register, create a WhatsApp channel, scan QR with the authorized phone, verify CONNECTED, activate the bot, and save a known reply rule such as `pricing`. Send one message from a separate authorized handset.
6. Run the read-only diagnostic with your actual gateway device slug:

    ```bash
    bash scripts/local-integration-check.sh YOUR_DEVICE_SLUG
    ```

**Do not delete volumes to repair n8n.** If its persisted key mismatches the
environment, run `python3 scripts/repair-n8n-key.py` and follow the recovery guide.
The n8n startup reconciles only its managed workflow by content hash. For a webhook publication conflict, rebuild both the API and n8n using the [webhook recovery guide](docs/n8n-webhook-recovery.md).

### Voice notes without speech models

With `VOICE_ENABLED=false`, active WhatsApp bots now send a free bilingual numbered menu from the first nine saved keywords. A valid digit selects the exact rule once within 10 minutes. Open **Bot configuration → WhatsApp voice notes** to enable optional Vosk, choose keyboard microphone guidance (no server speech model or extra menu session), select experimental quick replies or lists, or ignore audio. An optional HTTPS browser mic lets customers dictate, edit and open WhatsApp. Browser recognition may use an online provider.

For a simpler option, choose **Keyboard microphone guidance** with Vosk disabled. Customers dictate into their phone keyboard or send a saved keyword via a pre-filled WhatsApp link. The existing n8n workflow handles audio metadata without a new node. Guidance consumes one normal reply quota; numbered prompts remain free. In **Share keyword links and QR codes**, copy a saved keyword link or generate/download its QR locally. No public mic page or external transcription credentials are required.

See [Voice menu setup, privacy and acceptance](docs/voice-menu.md) before upgrading. Existing bots that should stay silent must choose **Ignore voice notes**.

### Optional voice commands

Set `VOICE_ENABLED=true` and a unique `VOICE_INTERNAL_SECRET` (at least 32
characters). Run `docker compose --profile voice up -d --build`, then
`bash scripts/voice-local-check.sh`. FFmpeg converts OGG/Opus to 16 kHz mono raw PCM;
Vosk uses pinned models, a per-device grammar and minimum 0.85 confidence.
Voice never calls an LLM. Unknown/conflicting commands abstain. See the voice
guide for limitations and privately evaluating real recordings.

### Optional asynchronous inbound delivery

After validating the synchronous stack, set `INBOUND_QUEUE_ENABLED=true` and
recreate RelayWA (`docker compose up -d --build relaywa`). The HTTP response now
acknowledges durable queue acceptance (202; **not** delivered). A bounded worker
processes the encrypted PostgreSQL job, claims the delivery ledger, checks
quota and sends through GOWA. Monitor `QUEUED/RUNNING/SENT/SKIPPED/REVIEW`; drain
pending work before disabling queue mode. No automatic resend of ambiguous
provider operations.

### Optional local observability

Set a unique `METRICS_TOKEN` and
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://jaeger:4318/v1/traces` in your private
.env. Then run:

```bash
docker compose --profile observability up -d --build
```

- Prometheus UI: http://127.0.0.1:9090
- Jaeger UI: http://127.0.0.1:16686
- Authenticated metrics: `GET /api/metrics` with `Authorization: Bearer <METRICS_TOKEN>`.
- Correlate requests using response `x-trace-id` and W3C `traceparent`. No message
  bodies, phones, credentials or tenant labels are intentionally exported.
- The exporter sends bounded OTLP/HTTP JSON batches. Jaeger local storage is
  in-memory; configure a production collector/storage separately.

## System data flow

```mermaid
flowchart LR
  U[Business owner] --> UI[React dashboard]
  UI --> API[Express API]
  WA[WhatsApp contact] <--> G[GOWA]
  G -->|Signed inbound webhook| API
  API -->|Authenticated normalized event| N[n8n]
  N -->|Internal process endpoint| API
  API --> PG[(PostgreSQL)]
  API -. Optional durable queue .-> Q[Background worker]
  Q --> PG
  API -->|Optional offline media| V[Vosk and FFmpeg]
  Q -->|Optional offline media| V
  API -->|Confirmed send| G
  Q -->|Confirmed send| G
  API -. metrics .-> P[Prometheus]
  API -. OTLP traces .-> J[Jaeger]
```

| Service | Local host URL | Docker internal address |
|---|---|---|
| RelayWA | http://localhost:3000 | relaywa:3000 |
| GOWA | http://127.0.0.1:3001 | gowa:3000 |
| n8n | http://127.0.0.1:5678 | n8n:5678 |
| PostgreSQL | not published | postgres:5432 |
| Voice | not published | voice:8090 |
| Prometheus (optional) | http://127.0.0.1:9090 | prometheus:9090 |
| Jaeger (optional) | http://127.0.0.1:16686 | jaeger:4318 |

## Key capabilities

- Device pairing, rules, bot activation, Unicode/case-insensitive matching,
  whole words, edit distance, n-grams, Jaro-Winkler, transliteration and intent
  matching; conservative ambiguity handling. Text AI fallback is optional and
  plan/config dependent. The offline voice path is a separate strict matcher.
- Tenant registration, revocable JWT sessions, role-based administration,
  encrypted sensitive settings, atomic message quotas, plan approval.
- WhatsApp GOWA, Telegram, Instagram and embeddable web widget adapters.
  External channel credentials and provider delivery must be tested separately.
- Payment instructions and customer follow-up tasks; this is not a payment gateway.
- Admin delivery review, message logs, tenant device diagnostics, security
  history and subscription usage.

| Plan | Channels | Messages per cycle | Optional AI |
|---|---:|---:|---|
| Free | 1 | 100 | No |
| Pro | 2 | 2,500 | Yes |
| Business | 5 | 15,000 | Yes |

![Dashboard](docs/images/dashboard-overview.png)
![Bot rule preview](docs/images/bot-presets-dryrun.png)

## Project structure

```text
server.ts                       API composition/bootstrap only
server/
  runtime.ts                    Config, authentication, shared runtime helpers
  controllers/
    auth.ts                     Registration, login, refresh and session routes
    tenant.ts                   Subscription, admin and security routes
    devices.ts                  Pairing, bot configuration, history
    channels.ts                 Telegram, Instagram and website widget
    commerce.ts                 Merchant profile, follow-ups and order webhook
    messaging.ts                Signed GOWA webhook and n8n routes
  services/
    replies.ts                  Quota, intent, contextual text replies
    inbound.ts                  Delivery orchestration and strict voice replies
    queueWorker.ts              Durable PostgreSQL inbound work processor
  db.ts                         Repository / transaction layer
  tenantScope.ts                Async tenant context and restricted DB role
  telemetry.ts                  W3C tracing, Prometheus metrics, OTLP exporter
  crypto.ts                     Password hashing and field encryption
  gowaClient.ts                 Authenticated and TLS-pinned gateway client
  gowaWebhook.mjs               Signature, normalization and workflow contract
  voiceReply.mjs                Per-device grammar and strict command selection
  supabaseAuth.ts               Optional external login integration
backend/
  schema.sql                    Database schema and additive migrations
  tenant-rls.sql                Restricted role / row-level security policies
  server.js, quotaService.js     Legacy reference, not Compose runtime
src/
  components/                   React dashboard and administration
  lib/                          Shared matcher, templates, quotas, API client
services/
  gowa/, gowa-tls/                Messaging gateway and TLS proxy
  n8n/                          Workflow publication and key recovery
  voice/                        FFmpeg, Vosk, pinned models and evaluation
n8n/multi-tenant-gowa-n8n.json    Two-node workflow
observability/prometheus.yml     Optional authenticated metrics scrape
tests/integration/               Real DB/API/n8n contract tests with fixtures
scripts/                         Operational checks and test fixture tooling
docs/                            Architecture, recovery and release guidance
render.yaml                      Split hosted deployment blueprint
docker-compose.yml               Local deployment profiles
```

### Development and validation

```bash
npm install --no-audit --no-fund
npm run lint
npm run build:ui
npm run build:api
node --test server/gowaWebhook.test.mjs server/voiceReply.test.mjs services/n8n/resolve-encryption-key.test.mjs
node --import tsx --test server/*.test.ts src/lib/*.test.ts
python3 -m unittest discover -s scripts -p test_repair_n8n_key.py -v
```

For development-only SQLite preview, use `TENANT_RLS_ENABLED=false`,
`INBOUND_QUEUE_ENABLED=false`, omit DATABASE_URL, then `npm run dev`.
Production requires PostgreSQL. Never commit .env, local database files,
credential exports or human voice recordings.

CI builds the application and container profiles, exercises real PostgreSQL
RLS/queue/restart, real n8n workflows and cached-key recovery, real Vosk/FFmpeg
and synthetic GOWA boundary. The CI checks do not send live WhatsApp messages.

## Release acceptance

Keep the engineering pull request in draft until all required CI jobs pass on
the exact head and your authorized local staging handset confirms message
receive/send, deduplication, correct text/voice replies, quota and restart
recovery. The provided live script is read-only and requires your operator
confirmation. Do not infer production readiness from a mock provider or
synthetic speech tests. See [acceptance matrix](docs/architecture/ACCEPTANCE.md).
