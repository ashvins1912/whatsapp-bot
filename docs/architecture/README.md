# RelayWA engineering architecture

## Components and boundaries

| Component | Responsibility | Failure boundary |
|---|---|---|
| React/Vite | Tenant/admin UX, QR and configuration, logs and plans | UI failure must not alter message processing |
| Express composition root | Configuration, middleware, route registration, lifecycle | API startup fails on missing required config or DB |
| Auth/tenant/device/channel/commerce/messaging controllers | Domain HTTP input, authentication and authorization | Preserve endpoint names and request/response contracts |
| Reply service | Message authorization, intent matching, optional AI, contextual replies | Text fallback only within quota; voice never invokes AI |
| Inbound service | Durable delivery claim, text/voice work, send and acknowledgement | Uncertain provider send transitions REVIEW |
| Queue worker | Bounded PostgreSQL-backed jobs, optional async mode | Pending work persists; stale running job reconciled, never blindly retried |
| PostgreSQL | Tenant data, quota, idempotency, delivery ledger, jobs | Transactions and constraints enforce ownership and claims |
| GOWA | Pair session, receive event, fetch OGG, send | Provider ID required for SENT; provider is not final handset/read receipt |
| n8n | Authenticated workflow relay | JSON schema, exact URL and authenticated callback, no business logic duplication |
| Voice sidecar | Bounded decoding and constrained dual-language speech | No external runtime API; reject ambiguous/unknown |
| Observability | Prometheus scrape and optional OTLP to Jaeger | Export failure cannot block messages |

```mermaid
flowchart TB
  R[server.ts] --> M[Security and tracing middleware]
  M --> A[Auth controller]
  M --> T[Tenant controller]
  M --> D[Device controller]
  M --> C[Channels controller]
  M --> E[Commerce controller]
  M --> W[Messaging controller]
  W --> I[Inbound delivery service]
  W --> Q[Queue repository]
  Q --> J[Background worker]
  J --> I
  I --> B[Reply service]
  I --> V[Offline voice adapter]
  I --> G[GOWA adapter]
  A --> P[DB repository]
  T --> P
  D --> P
  E --> P
  C --> B
  B --> P
  Q --> P
  I --> P
  P --> S[(PostgreSQL)]
```

### Spring Boot analogy

Express controllers map to @RestController, reply/inbound services to @Service,
db.ts to repository and transaction layer, tenantScope and runtime middleware
to Spring Security context/filters, GOWA/n8n adapters to HTTP clients, and queue
worker to a scheduled background consumer. The application remains a modular
monolith with independent supporting services, not six separately deployed APIs.

## End-to-end messaging

```mermaid
sequenceDiagram
 participant C as Customer
 participant G as GOWA
 participant A as API
 participant N as n8n
 participant Q as PostgreSQL queue
 participant W as Worker / inbound service
 participant D as DB delivery ledger
 C->>G: Text or voice note
 G->>A: Signed raw webhook
 A->>A: HMAC/timestamp and envelope validation
 A->>N: Normalized event with internal secret and traceparent
 N->>A: Process and send API
 alt Async queue enabled
   A->>Q: Insert encrypted job, dedupe key
   A-->>N: Queued, not sent
   N-->>A: Queue acknowledgement
   A-->>G: HTTP 202
   W->>Q: Atomically claim next job
 else Synchronous mode
   A->>W: Process request inline
 end
 W->>D: Claim device/message key; enforce quota
 W->>W: Match text or validate speech command
 W->>D: Persist SENDING before provider call
 W->>G: Idempotency-key and device-specific send
 G-->>W: Success + provider ID or failure
 W->>D: SENT + audit log / REVIEW / SKIPPED
 W->>Q: Finish job if async
 G-->>C: Actual handset delivery (live acceptance)
```

## Data model

```mermaid
erDiagram
 USERS ||--|| SUBSCRIPTIONS : owns
 USERS ||--o{ WHATSAPP_DEVICES : configures
 USERS ||--o{ USER_SESSIONS : authenticates
 USERS ||--o{ SECURITY_AUDIT_LOGS : generates
 USERS ||--o{ PLAN_REQUESTS : requests
 USERS ||--o| PAYMENT_PROFILES : configures
 USERS ||--o{ FOLLOWUP_RULES : defines
 USERS ||--o{ CUSTOMER_FOLLOWUPS : owns
 WHATSAPP_DEVICES ||--o{ CUSTOMER_FOLLOWUPS : dispatches
 WHATSAPP_DEVICES ||--o{ MESSAGE_LOGS : owns
```

The gateway slug is stored as gowa_device_id. inbound_jobs, inbound_delivery
and webhook_idempotency associate by slug, not the device UUID. Their
(device_id,message_id) keys are logical gateway keys. Composite foreign keys
ensure device-linked logs and follow-up records cannot reference another
tenant's device, even in system writes.

## RLS model

```mermaid
flowchart LR
 U[User JWT] --> V[Validate session and role]
 V --> A[AsyncLocalStorage tenant UUID]
 A --> TX[Begin transaction]
 TX --> SR[SET LOCAL ROLE relaywa_tenant_scope]
 SR --> SC[set_config relaywa.tenant_id transaction-local]
 SC --> DB[PostgreSQL RLS USING and WITH CHECK]
 DB --> END[COMMIT or ROLLBACK resets scope]
 V -->|Explicit admin middleware| SYS[System context]
 SYS --> OWN[Trusted owner pool]
```

RLS is enforced for authenticated tenant HTTP routes when enabled. System
authentication lookups, webhooks, queue operations and explicitly authorized
admin routes retain owner operations. This is defense in depth, not a
SQL-injection sandbox or independent per-tenant database. Restricted role
cannot log in, own tables, inherit roles or bypass RLS. SQLite development
preview has application authorization only. See OPERATIONS for managed DB.

## Matching and voice

Text normalization includes Unicode case folding, punctuation/whitespace,
whole-word/phrase boundaries, Damerau-Levenshtein, character n-gram Dice,
Jaro-Winkler, supported phonetic/transliteration forms, intent and negation
analysis. Ambiguous candidates do not choose a random configured rule. The
default active-bot text acknowledgement can still consume quota. Voice follows
separate strict command grammar, minimum confidence and unique match:
OGG -> authenticated download -> FFmpeg 16kHz mono s16le -> Vosk per-language
recognizers -> candidate confidence validation -> unique tenant rule -> atomic
quota -> send. Out-of-vocabulary or ambiguous speech abstains.

## Delivery and queue state

```mermaid
stateDiagram-v2
 [*] --> QUEUED
 QUEUED --> RUNNING: SKIP LOCKED
 RUNNING --> SENT: Confirmed ledger
 RUNNING --> SKIPPED: No reply or blocked
 RUNNING --> REVIEW: Uncertain or stale
 REVIEW --> [*]: Human reconciliation required
 SENT --> [*]
 SKIPPED --> [*]
```

Synchronous inbound_delivery states PROCESSING / SENDING / SENT / SKIPPED /
REVIEW are independent of job state. The worker never equates queued with
sent. Database claim token prevents an old worker from overwriting a newer
state; stale jobs resolve confirmed ledger outcomes or enter REVIEW. This
is at-most-one automatic send attempt under the ledger, **not** distributed
exactly-once delivery. A crash between quota and provider confirmation
requires reconciliation. It does not automatically credit quota or resend.

## Design limitations

- Worker runs inside each API process, one concurrent job per process. It is
  not a separate Redis/Kafka cluster, and strict ordering across API replicas
  is not guaranteed. Review backlog before resizing replicas or disabling it.
- RLS is enabled by default in local Compose, managed DB requires owner/DBA
  provision and explicit enable. Trusted internal operations remain privileged.
- Trace exporter is bounded, best effort, and excludes payloads. No full
  instrumentation of internal third-party n8n/GOWA execution; propagation
  correlates RelayWA spans across n8n callback. Jaeger memory is ephemeral.
- Voice corpus metrics reflect selected labelled samples, not population-level
  speech accuracy. Human staging data is private and collected only with consent.
- Other channel delivery and commerce follow-ups retain prior contracts;
  durable GOWA inbound queue is not a general outbound scheduler for all channels.
