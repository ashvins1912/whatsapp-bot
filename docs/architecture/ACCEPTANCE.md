# Architecture engineering acceptance matrix

This is a release gate register, not a production certification. Local
source validation uses a disposable PostgreSQL instance and mock messaging
transport. GitHub Actions validates PostgreSQL 16, actual n8n and actual
speech models; real provider and human handset tests are separate.

| ID | Improvement / acceptance | Evidence and gate |
|---|---|---|
| A1 | Modular HTTP and business services | Composition root, six controllers, reply and inbound service; TypeScript lint, UI/API builds and original regression tests |
| A2 | Durable background queue | Encrypted PostgreSQL jobs, bounded admission, SKIP LOCKED, claim token, stale recovery, queue ack != sent, duplicate/restart/failure integration |
| A3 | Central telemetry | Authenticated Prometheus scrape, queue gauges, W3C trace propagation, bounded OTLP exporter, local Prometheus/Jaeger profile; test token and PII absence |
| A4 | Database tenant isolation | Tenant Context + restricted role, RLS policy and composite constraints; cross-tenant reads/writes and HTTP access denied; hosted enablement requires DBA |
| A5 | Expanded offline voice evaluation | Synthetic volume/noise/accent corpus, independent private labelled-corpus tooling, reject ambiguous speech, report group counts and latency |
| A6 | Local live acceptance | Readiness and handset acceptance script; actual paired local account confirmation REQUIRED |
| A7 | Managed n8n JSON | Stable IDs, signatures, internal secret, trace header, sync and queued ack, real n8n key recovery and reimport tests |
| A8 | Production deployment | Build and container CI, Render blueprint and deployment secrets, data rollback plan, image digests and live provider validation REQUIRED |

## Verification commands

- npm run lint
- npm run build:api / npm run build:ui
- node --test server/gowaWebhook.test.mjs server/voiceReply.test.mjs services/n8n/resolve-encryption-key.test.mjs
- node --import tsx --test server/*.test.ts src/lib/*.test.ts
- CI: RELAYWA_ARCHITECTURE_TEST=1 ARCHITECTURE_TEST_DATABASE_URL=... node --import tsx tests/integration/architecture-runtime.ts (must be a fresh disposable local PostgreSQL database; test refuses pre-existing users table).
- CI: bash scripts/test-n8n-runtime.sh with fixture models and isolated images only.
- CI: real Vosk offline voice fixtures and variant corpus.
- Operator: run local readiness and live acceptance in OPERATIONS.md.

## Local engineering evidence

During architecture implementation: TypeScript lint, API and UI builds,
26 Node webhook/voice/key tests and 54 TypeScript unit tests passed.
The disposable PostgreSQL integration passed real tenant role and composite
FK checks, authenticated API tenant access, duplicate queue ingress, provider
acknowledgement failure, restart backlog and stale job recovery, metrics
authentication and trace propagation, with a synthetic gateway and n8n HTTP
boundary. The local PostgreSQL binary is not the Compose PostgreSQL 16 image;
CI must establish image-specific runtime evidence.

The UI build reported its existing large-bundle/config warning. Build
success alone is not performance certification. No live handset, human
recordings or hosted deployment was accessed by this change. Await exact-head
CI and authorized operator evidence.

No integration test is allowed to mutate production accounts or databases.
Never waive a failed test or assert full production readiness without the
live gate.
