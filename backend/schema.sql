-- ============================================================================
-- RelayWA — Multi-Tenant WhatsApp Bot SaaS PostgreSQL Schema
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users (Tenants & Admins)
CREATE TABLE IF NOT EXISTS users (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 VARCHAR(255) NOT NULL UNIQUE,
  supabase_uid          TEXT UNIQUE,
  password_hash         TEXT NOT NULL,
  name                  VARCHAR(120) NOT NULL,
  role                  VARCHAR(16) NOT NULL DEFAULT 'USER'
                          CHECK (role IN ('USER', 'ADMIN')),
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS supabase_uid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_supabase_uid ON users (supabase_uid);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

-- 2. Subscriptions (Tiered Limits & Atomic Quota Counters)
CREATE TABLE IF NOT EXISTS subscriptions (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                 UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  plan_code               VARCHAR(20) NOT NULL DEFAULT 'FREE'
                            CHECK (plan_code IN ('FREE', 'PRO', 'BUSINESS')),
  status                  VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                            CHECK (status IN ('ACTIVE', 'EXPIRED', 'PAST_DUE')),
  max_devices             INTEGER NOT NULL DEFAULT 1,
  monthly_message_limit   INTEGER NOT NULL DEFAULT 100,
  messages_used_this_cycle INTEGER NOT NULL DEFAULT 0,
  cycle_reset_at          TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  ai_enabled              BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status
  ON subscriptions (user_id, status);

-- 3. Connected Bot Channels (WhatsApp GOWA, Telegram, Instagram DM, Web Chat Widget)
CREATE TABLE IF NOT EXISTS whatsapp_devices (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gowa_device_id    VARCHAR(100) NOT NULL UNIQUE,
  channel_type      VARCHAR(24) NOT NULL DEFAULT 'WHATSAPP_GOWA'
                      CHECK (channel_type IN ('WHATSAPP_GOWA', 'TELEGRAM', 'INSTAGRAM', 'WEB_WIDGET')),
  channel_config    TEXT NOT NULL DEFAULT '',
  phone_number      VARCHAR(32),
  connection_status VARCHAR(24) NOT NULL DEFAULT 'DISCONNECTED'
                      CHECK (connection_status IN ('DISCONNECTED', 'QR_READY', 'CONNECTED')),
  bot_active        BOOLEAN NOT NULL DEFAULT FALSE,
  welcome_message   TEXT NOT NULL DEFAULT '',
  system_prompt     TEXT NOT NULL DEFAULT '',
  keyword_rules     JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_devices_user_id ON whatsapp_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_devices_gowa_id ON whatsapp_devices (gowa_device_id);

-- 4. Message Logs (Inbound/Outbound Audit & Quota Block History)
CREATE TABLE IF NOT EXISTS message_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id       UUID NOT NULL REFERENCES whatsapp_devices(id) ON DELETE CASCADE,
  recipient_phone VARCHAR(40) NOT NULL,
  direction       VARCHAR(16) NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  status          VARCHAR(32) NOT NULL
                    CHECK (status IN ('SENT', 'BLOCKED_QUOTA_EXCEEDED', 'FAILED')),
  message_preview TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_message_logs_user_created
  ON message_logs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_message_logs_device_created
  ON message_logs (device_id, created_at DESC);

-- 5. Revocable Server-Side Sessions (Short-lived JWT + Rotating Refresh Tokens)
CREATE TABLE IF NOT EXISTS user_sessions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_jti_hash     CHAR(64) NOT NULL UNIQUE,
  refresh_token_hash CHAR(64) NOT NULL UNIQUE,
  ip_hash            CHAR(64) NOT NULL,
  user_agent_summary VARCHAR(120) NOT NULL DEFAULT '',
  expires_at         TIMESTAMPTZ NOT NULL,
  revoked_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active
  ON user_sessions (user_id, revoked_at, expires_at);

-- 6. Security Audit Trail
CREATE TABLE IF NOT EXISTS security_audit_logs (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
  event_type VARCHAR(64) NOT NULL,
  ip_hash    CHAR(64) NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_user_created
  ON security_audit_logs (user_id, created_at DESC);

-- 7. Admin-Approved Plan Access Requests (Free Upgrades without Payment Gateway)
CREATE TABLE IF NOT EXISTS plan_requests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_plan VARCHAR(20) NOT NULL CHECK (requested_plan IN ('PRO', 'BUSINESS')),
  status         VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                   CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  user_note      TEXT NOT NULL DEFAULT '',
  admin_note     TEXT NOT NULL DEFAULT '',
  reviewed_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_plan_requests_status_created
  ON plan_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_plan_requests_user_created
  ON plan_requests (user_id, created_at DESC);

-- 8. Webhook Idempotency (Anti-Replay & Duplicate Retry Protection)
CREATE TABLE IF NOT EXISTS webhook_idempotency (
  idempotency_key VARCHAR(128) PRIMARY KEY,
  gowa_device_id  VARCHAR(100) NOT NULL,
  response_json   JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Merchant Customer Payment Modes Profile (Encrypted Configuration)
CREATE TABLE IF NOT EXISTS payment_profiles (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  config_enc TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Automated Ecommerce Order Follow-Up Rules
CREATE TABLE IF NOT EXISTS followup_rules (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trigger_type          VARCHAR(40) NOT NULL,
  enabled               BOOLEAN NOT NULL DEFAULT FALSE,
  device_id             UUID REFERENCES whatsapp_devices(id) ON DELETE SET NULL,
  delay_hours           INTEGER NOT NULL DEFAULT 0,
  message_template      TEXT NOT NULL DEFAULT '',
  include_payment_modes BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, trigger_type)
);

-- 11. Customer Order Follow-Up & Payment Requests Queue
CREATE TABLE IF NOT EXISTS customer_followups (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id              UUID NOT NULL REFERENCES whatsapp_devices(id) ON DELETE CASCADE,
  trigger_type           VARCHAR(40) NOT NULL,
  customer_name          VARCHAR(120) NOT NULL DEFAULT '',
  customer_contact       VARCHAR(80) NOT NULL,
  order_id               VARCHAR(64) NOT NULL DEFAULT '',
  product_name           VARCHAR(160) NOT NULL DEFAULT '',
  amount_display         VARCHAR(48) NOT NULL DEFAULT '',
  currency_code          VARCHAR(8) NOT NULL DEFAULT '',
  outbound_message_id    TEXT NOT NULL DEFAULT '',
  status                 VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED',
  custom_payment_note    TEXT NOT NULL DEFAULT '',
  custom_qr_data_url     TEXT NOT NULL DEFAULT '',
  custom_payment_link    TEXT NOT NULL DEFAULT '',
  selected_payment_modes JSONB NOT NULL DEFAULT '[]'::jsonb,
  customer_feedback      TEXT NOT NULL DEFAULT '',
  last_message_sent      TEXT NOT NULL DEFAULT '',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at                TIMESTAMPTZ,
  completed_at           TIMESTAMPTZ
);

ALTER TABLE customer_followups ADD COLUMN IF NOT EXISTS currency_code VARCHAR(8) NOT NULL DEFAULT '';
ALTER TABLE customer_followups ADD COLUMN IF NOT EXISTS outbound_message_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_customer_followups_user_created
  ON customer_followups (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_followups_outbound_msg
  ON customer_followups (user_id, outbound_message_id);

-- Durable inbound delivery ledger; uncertain sends require reconciliation.
CREATE TABLE IF NOT EXISTS inbound_delivery (
 device_id TEXT NOT NULL, message_id TEXT NOT NULL,
 state TEXT NOT NULL CHECK (state IN ('PROCESSING','SENDING','SENT','SKIPPED','REVIEW')),
 payload_enc TEXT NOT NULL DEFAULT '',
 reply_enc TEXT NOT NULL DEFAULT '',
 provider_message_id TEXT,
 reason_code TEXT,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(device_id,message_id)
);

-- Safe additive upgrades for volumes created on previous releases.
ALTER TABLE inbound_delivery ADD COLUMN IF NOT EXISTS payload_enc TEXT NOT NULL DEFAULT '';
ALTER TABLE inbound_delivery ADD COLUMN IF NOT EXISTS reply_enc TEXT NOT NULL DEFAULT '';
ALTER TABLE inbound_delivery ADD COLUMN IF NOT EXISTS provider_message_id TEXT;
ALTER TABLE inbound_delivery ADD COLUMN IF NOT EXISTS reason_code TEXT;
CREATE INDEX IF NOT EXISTS idx_inbound_delivery_history_sent ON inbound_delivery(device_id,updated_at) WHERE state='SENT' AND provider_message_id IS NOT NULL;

-- Enforce ownership invariants even when a privileged system operation writes.
CREATE UNIQUE INDEX IF NOT EXISTS idx_device_tenant_key ON whatsapp_devices(id,user_id);
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='message_log_device_tenant_fk' AND conrelid='message_logs'::regclass) THEN
   ALTER TABLE message_logs ADD CONSTRAINT message_log_device_tenant_fk FOREIGN KEY(device_id,user_id) REFERENCES whatsapp_devices(id,user_id);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='followup_device_tenant_fk' AND conrelid='customer_followups'::regclass) THEN
   ALTER TABLE customer_followups ADD CONSTRAINT followup_device_tenant_fk FOREIGN KEY(device_id,user_id) REFERENCES whatsapp_devices(id,user_id);
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='rule_device_tenant_fk' AND conrelid='followup_rules'::regclass) THEN
   ALTER TABLE followup_rules ADD CONSTRAINT rule_device_tenant_fk FOREIGN KEY(device_id,user_id) REFERENCES whatsapp_devices(id,user_id);
 END IF;
END $$;

-- PostgreSQL-owned durable queue. Payload is encrypted by the API before insert.
CREATE TABLE IF NOT EXISTS inbound_jobs (
 device_id TEXT NOT NULL, message_id TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','RUNNING','SENT','SKIPPED','REVIEW')),
 payload_enc TEXT NOT NULL, claim_token UUID,
 reason_code TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(device_id,message_id)
);
CREATE INDEX IF NOT EXISTS inbound_jobs_pending ON inbound_jobs(created_at) WHERE state='QUEUED';
CREATE INDEX IF NOT EXISTS inbound_jobs_stale ON inbound_jobs(updated_at) WHERE state='RUNNING';

-- Internal only. No grants to tenant clients, no plaintext sender or menu content.
CREATE TABLE IF NOT EXISTS voice_menus (
  device_id UUID NOT NULL REFERENCES whatsapp_devices(id) ON DELETE CASCADE,
  sender_key TEXT NOT NULL,
  choices JSONB NOT NULL,
  token_hash TEXT UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY(device_id,sender_key)
);
ALTER TABLE voice_menus ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS voice_menu_expiry ON voice_menus(expires_at);
