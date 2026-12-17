# Operations and upgrade guide

## Safe local update

Back up PostgreSQL and existing GOWA/n8n volumes using your normal secure
procedure. Preserve .env and existing encryption material. Do not delete
volumes. Stop using any existing DB WAL/SHM files committed to the repository;
they are runtime artifacts, not an application database backup. Prior Git
history may still retain them and should be reviewed privately.

Run docker compose up -d --build; check docker compose ps and /api/health.
Health tests the database connection and reports queue_enabled and tenant_rls.
The n8n managed workflow hash causes reimport/publication on JSON changes.
The preserved-key policy resolves existing n8n volume settings. If required:
python3 scripts/repair-n8n-key.py.

## RLS enablement

Local Compose uses TENANT_RLS_ENABLED=true and TENANT_RLS_AUTO_PROVISION=true.
The schema adds ownership foreign keys, creates the queue and optionally
provisions the restricted role and policies (backend/tenant-rls.sql). Existing
cross-tenant rows will make the constraint upgrade fail; review the affected
records in an authorized maintenance window, never mass-delete or disable
the constraint to conceal the problem.

For managed PostgreSQL run schema.sql then tenant-rls.sql using the application
owner (or ask the database administrator to provision the NOLOGIN role and grant
membership to the application owner). Set TENANT_RLS_ENABLED=true and
TENANT_RLS_AUTO_PROVISION=false after confirming the role, policy and grants.
Startup refuses missing/unsafe roles and incomplete policies. Render preserves
the existing deployment default OFF until this operator step; verify with the
health endpoint. RLS policies apply to the restricted role, not the trusted
owner. Keep database credentials out of browsers and other services.

## Queue mode

1. First confirm synchronous local messaging (INBOUND_QUEUE_ENABLED=false).
2. Set INBOUND_QUEUE_ENABLED=true in .env; recreate relaywa.
3. GOWA webhook HTTP 202 means queued, not sent. n8n webhook can return HTTP
   200 with queued=true,sent=false, while the application maps it to 202.
4. Worker claims one job every 500 ms when idle using FOR UPDATE SKIP LOCKED.
   Admission limits: 10,000 pending/running jobs globally, 500 per gateway
   device. Backpressure returns 503, never false acceptance. Terminal job
   payloads are cleared; keys remain for deduplication. Pending work survives
   restart. A stale 10-minute RUNNING claim is reconciled with known ledger
   status or marked REVIEW. No automatic ambiguous resend.
5. GET /api/devices/:deviceId/inbound-deliveries (tenant auth) shows delivery
   and recent job metadata. GET /api/admin/delivery-review (ADMIN) shows
   unresolved ledger/jobs. These responses omit stored message bodies.
6. Before disabling queue or scaling down, allow QUEUED and RUNNING to drain.
   Reconcile REVIEW against provider evidence. Do not manually reset states
   or delete records merely to retry messages. Terminal-key retention is an
   operator policy; do not purge while provider replays are possible.

## Observability

Set METRICS_TOKEN and OTEL_EXPORTER_OTLP_TRACES_ENDPOINT in .env, enable the
observability profile. Prometheus binds 127.0.0.1:9090 and Jaeger
127.0.0.1:16686; never expose these ports on a public interface. Configure
unique non-production tokens; Prometheus reads the Compose secret, not a
committed value. The metrics endpoint accepts Bearer METRICS_TOKEN (or the
internal n8n secret when no token configured). Scrape secret must match.

Example PromQL:
- sum(rate(relaywa_operation_duration_seconds_count{outcome="error"}[5m])) by(operation)
- histogram_quantile(0.95,sum(rate(relaywa_operation_duration_seconds_bucket[5m])) by(le,operation))
- relaywa_queue_jobs{state=~"QUEUED|RUNNING|REVIEW"}

Alert on growing queued/review count, elevated errors and long latency.
Metric values are process-local except database queue gauges. Do not log
Authorization, media URLs, payloads or customer content. Traces are W3C
correlated and exported via bounded OTLP/HTTP; collector downtime increments
trace_export errors but does not prevent messaging. Jaeger all-in-one is for
local diagnostics, not durable production tracing.

## Voice corpus evaluation (private)

Generate synthetic fixtures plus variation manifest with:
bash scripts/generate-voice-fixtures.sh /tmp/relaywa-fixtures
bash scripts/generate-voice-variants.sh /tmp/relaywa-fixtures

For consented human speech, create a local folder of OGG samples and
manifest.json with this structure (fictional file names):

```json
{"cases":[{"file":"speaker01-quiet.ogg","group":"quiet","grammar":{"en":["pricing","help"],"hi":["कीमत","मदद"]},"expected":{"language":"en","text":"pricing"}},{"file":"negative.ogg","group":"out_of_grammar","grammar":{"en":["pricing","help"],"hi":[]},"expected":null}]}
```

Use unique samples and groups quiet/noisy/accent/out_of_grammar/silence/
mixed_language. Label independently before recognition; use only authorized,
consented recordings. Do not commit or upload recordings. Build the voice
image, mount the folder read-only, disable networking and run evaluator:

```bash
docker build -t relaywa-voice-eval -f services/voice/Dockerfile .
docker run --rm --network none \
  --mount "type=bind,src=$PWD/services/voice/evaluate_corpus.py,dst=/app/evaluate_corpus.py,readonly" \
  --mount "type=bind,src=/absolute/private/corpus,dst=/fixtures,readonly" \
  relaywa-voice-eval python /app/evaluate_corpus.py /fixtures /fixtures/manifest.json \
  --max-wrong-rate 0 --min-correct-decision-rate .8
```

Report counts per group: correct acceptance, wrong acceptance, positive
abstention, correct rejection and latency P50/P95. The .8 decision threshold
above is an example staging gate, not a measured accuracy guarantee. Synthetic
CI uses a distinct threshold and existing positive controls. Large representative
human speech tests and deployment-specific latency remain mandatory.

## Live WhatsApp (authorized local staging)

Set VOICE_ENABLED=true for voice acceptance; configure pricing/कीमत rules with
known replies, one active device and sufficient quota. Run:
- bash scripts/local-integration-check.sh YOUR_DEVICE_SLUG
- bash scripts/voice-local-check.sh
- bash scripts/voice-live-acceptance.sh YOUR_DEVICE_SLUG

The last command prompts you to send from a separate handset and observe
actual replies. It compares provider ID and quota, and confirms silence
abstention. Run once with queue disabled and again with queue enabled; verify
one reply per inbound ID, status and provider ID, and check metrics. Repeat
after restarting API/n8n while preserving volumes. This must be performed by
the operator in their own local stack, not simulated by CI.
