# Delivery ledger
PostgreSQL is required for inbound processing. The unique device/message key claims each event before quota consumption. SENDING is persisted before calling GOWA; SENT is recorded only after its successful response. Uncertain outcomes return 409 on replay rather than silently resend. Operators must reconcile PROCESSING, SENDING and REVIEW against provider evidence. This is a durable deduplication ledger, not a transactional outbox: payload persistence, atomic quota/reply creation, reconciliation UI and safe retry remain open. Do not reset states blindly.

Encrypted inbound and reply payloads are now persisted for fresh databases. GET /api/admin/delivery-review exposes unresolved metadata only to authenticated admins. No automatic replay or operator state mutation is enabled; provider reconciliation remains required. Existing databases with the earlier ledger schema require an explicit schema update before using this revision.

The current revision adds additive, repeatable PostgreSQL migrations for payload/reply/provider-ID columns. New inbound sends use stable, device-scoped GOWA idempotency keys and only write a SENT audit log in the same transaction as a provider-confirmed ledger transition. New quota cache responses are encrypted; previously stored cache entries remain subject to retention review. Recovery is still intentionally fail-closed for ambiguous deliveries. See production-integration-acceptance.md for runtime and live acceptance.

## Optional background queue

The optional PostgreSQL inbound_jobs worker now durably queues authenticated normalized events, tracks QUEUED/RUNNING/terminal states and avoids blindly retrying stale/uncertain sends. It is not a fully transactional outbox for all channels. See [operations](architecture/OPERATIONS.md).
