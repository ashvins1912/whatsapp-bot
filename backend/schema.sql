-- ============================================================================
-- RelayWA — Multi-Tenant WhatsApp Bot SaaS PostgreSQL Schema
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users (Tenants)
CREATE TABLE IF NOT EXISTS users (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email                 VARCHAR(255) NOT NULL UNIQUE,
  password_hash         TEXT NOT NULL,
  name                  VARCHAR(120) NOT NULL,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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

-- 3. WhatsApp Devices (GOWA Multi-Device Mapping & Bot Configuration)
CREATE TABLE IF NOT EXISTS whatsapp_devices (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gowa_device_id    VARCHAR(100) NOT NULL UNIQUE,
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
