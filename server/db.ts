import { resolveDatabaseUrl } from './databaseConfig';
import { effectiveVoiceMode } from './services/voiceMenu';
import { scopedQuery, scopedConnect, tenantRlsEnabled, verifyTenantRole, currentTenant, systemScope } from './tenantScope';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import {
  PLAN_DEFINITIONS,
  matchKeywordIntelligent,
  type ChannelType,
  type DeviceConnectionStatus,
  type KeywordRule,
  type MessageDirection,
  type MessageStatus,
  type PlanCode,
  type PlanRequestStatus,
  type SubscriptionStatus,
  type UserRole,
} from '../src/lib/quotaRules';
import {
  isValidBotResponseLanguage,
  isValidBusinessMode,
  type BotResponseLanguage,
  type BusinessMode,
} from '../src/lib/affectiveEngine';
import type { MatchAlgorithm } from '../src/lib/intelligentMatcher';
import {
  redactChannelConfig,
  type ChannelCredentialsConfig,
  type RedactedChannelSummary,
} from '../src/lib/channelHelpers';
import { isValidAssistantTone } from '../src/lib/channelMeta';
import {
  DEFAULT_ASSISTANT_PERSONA,
  type AssistantTone,
} from '../src/lib/conversationalAssistant';
import {
  FOLLOWUP_TRIGGER_META,
  createDefaultFollowupRules,
  createDefaultPaymentProfile,
  getEnabledPaymentModes,
  isSafeHttpUrl,
  isValidFollowupStatus,
  isValidFollowupTrigger,
  isValidQrImageDataUrl,
  sanitizePaymentProfile,
  type CustomerFollowupTask,
  type CustomerPaymentProfile,
  type FollowupRuleConfig,
  type FollowupStatus,
  type FollowupTriggerType,
  type PaymentModeKey,
} from '../src/lib/commerceFollowup';
import {
  resolveEffectiveDbSslState,
  type EffectiveDbSslState,
} from './dbSslCerts';
import {
  decryptField,
  encryptField,
  getFieldEncryptionKey,
  hashPasswordScrypt,
  sha256Hex,
} from './crypto';

const { Pool } = pg;

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  password_hash: string;
  failed_login_attempts: number;
  locked_until: string | null;
  created_at: string;
}

export interface SubscriptionRecord {
  id: string;
  user_id: string;
  plan_code: PlanCode;
  status: SubscriptionStatus;
  max_devices: number;
  monthly_message_limit: number;
  messages_used_this_cycle: number;
  cycle_reset_at: string;
  ai_enabled: boolean;
  updated_at: string;
}

export interface DeviceRecord {
  id: string;
  user_id: string;
  gowa_device_id: string;
  channel_type: ChannelType;
  channel_summary: RedactedChannelSummary;
  phone_number: string | null;
  connection_status: DeviceConnectionStatus;
  bot_active: boolean;
  welcome_message: string;
  system_prompt: string;
  keyword_rules: KeywordRule[];
  created_at: string;
  updated_at: string;
}

export interface MessageLogRecord {
  id: string;
  user_id: string;
  device_id: string;
  gowa_device_id?: string;
  recipient_phone: string;
  direction: MessageDirection;
  status: MessageStatus;
  message_preview: string;
  created_at: string;
}

export interface UserSessionRecord {
  id: string;
  user_id: string;
  token_jti_hash: string;
  refresh_token_hash: string;
  ip_hash: string;
  user_agent_summary: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
  last_seen_at: string;
}

export interface SecurityAuditRecord {
  id: string;
  user_id: string | null;
  event_type: string;
  ip_hash: string;
  detail: string;
  created_at: string;
}

export interface PlanRequestRecord {
  id: string;
  user_id: string;
  user_email?: string;
  user_name?: string;
  current_plan?: PlanCode;
  messages_used_this_cycle?: number;
  monthly_message_limit?: number;
  device_count?: number;
  requested_plan: 'PRO' | 'BUSINESS';
  status: PlanRequestStatus;
  user_note: string;
  admin_note: string;
  reviewed_by: string | null;
  created_at: string;
  reviewed_at: string | null;
}

export interface QuotaConsumeResult {
  allowed: boolean;
  reason?:
    | 'DEVICE_NOT_FOUND'
    | 'BOT_INACTIVE'
    | 'SUBSCRIPTION_INACTIVE'
    | 'QUOTA_EXCEEDED'
    | 'NO_MATCHING_RULE'
    | 'VOICE_RULE_CHANGED';
  deduplicated?: boolean;
  user_id?: string;
  device_id?: string;
  plan_code?: PlanCode;
  ai_enabled?: boolean;
  welcome_message?: string;
  system_prompt?: string;
  keyword_rules?: KeywordRule[];
  matched_rule?: KeywordRule | null;
  matched_algorithm?: MatchAlgorithm | null;
  matched_confidence?: number;
  business_mode?: BusinessMode;
  response_language?: BotResponseLanguage;
  interactive_buttons?: boolean;
  assistant_enabled?: boolean;
  assistant_name?: string;
  assistant_tone?: AssistantTone;
  remaining_quota?: number;
  monthly_message_limit?: number;
  messages_used_this_cycle?: number;
}

const DATABASE_URL = resolveDatabaseUrl(process.env);
let pgPool: pg.Pool | null = null;
let sqliteDb: DatabaseSync | null = null;
let fieldKey: Buffer = getFieldEncryptionKey(process.env.JWT_SECRET || 'relaywa-ephemeral-dev-key');

export function configureFieldEncryptionKey(secretMaterial: string): void {
  fieldKey = getFieldEncryptionKey(secretMaterial);
}

function parseRules(raw: unknown): KeywordRule[] {
  if (Array.isArray(raw)) return raw as KeywordRule[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapPgSubscription(row: Record<string, unknown>): SubscriptionRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    plan_code: row.plan_code as PlanCode,
    status: row.status as SubscriptionStatus,
    max_devices: Number(row.max_devices),
    monthly_message_limit: Number(row.monthly_message_limit),
    messages_used_this_cycle: Number(row.messages_used_this_cycle),
    cycle_reset_at: new Date(String(row.cycle_reset_at)).toISOString(),
    ai_enabled: Boolean(row.ai_enabled),
    updated_at: new Date(String(row.updated_at)).toISOString(),
  };
}

function mapSqliteSubscription(row: Record<string, unknown>): SubscriptionRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    plan_code: row.plan_code as PlanCode,
    status: row.status as SubscriptionStatus,
    max_devices: Number(row.max_devices),
    monthly_message_limit: Number(row.monthly_message_limit),
    messages_used_this_cycle: Number(row.messages_used_this_cycle),
    cycle_reset_at: String(row.cycle_reset_at),
    ai_enabled: Boolean(row.ai_enabled),
    updated_at: String(row.updated_at),
  };
}

function decryptChannelConfig(raw: unknown): ChannelCredentialsConfig {
  if (!raw || typeof raw !== 'string') return {};
  const decrypted = decryptField(raw, fieldKey);
  if (!decrypted) return {};
  try {
    const parsed = JSON.parse(decrypted);
    return parsed && typeof parsed === 'object' ? (parsed as ChannelCredentialsConfig) : {};
  } catch {
    return {};
  }
}

function mapDevice(row: Record<string, unknown>): DeviceRecord {
  const channelTypeRaw = String(row.channel_type || 'WHATSAPP_GOWA');
  const channelType: ChannelType =
    channelTypeRaw === 'TELEGRAM' ||
    channelTypeRaw === 'INSTAGRAM' ||
    channelTypeRaw === 'WEB_WIDGET'
      ? channelTypeRaw
      : 'WHATSAPP_GOWA';
  const decConfig = decryptChannelConfig(row.channel_config);

  return {
    id: String(row.id),
    user_id: String(row.user_id),
    gowa_device_id: String(row.gowa_device_id),
    channel_type: channelType,
    channel_summary: {...redactChannelConfig(decConfig),...(channelType==='WHATSAPP_GOWA'?
      {voice_mode:effectiveVoiceMode(decConfig.voice_mode,process.env.VOICE_ENABLED==='true')}: {})},
    phone_number: row.phone_number ? String(row.phone_number) : null,
    connection_status: row.connection_status as DeviceConnectionStatus,
    bot_active: Boolean(row.bot_active),
    welcome_message: decryptField(String(row.welcome_message || ''), fieldKey),
    system_prompt: decryptField(String(row.system_prompt || ''), fieldKey),
    keyword_rules: parseRules(row.keyword_rules),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function buildPgPoolConfig(): pg.PoolConfig {
  const sslState = resolveEffectiveDbSslState(DATABASE_URL);
  let ssl: pg.PoolConfig['ssl'] = false;

  if (sslState.ssl_enabled) {
    ssl = {
      rejectUnauthorized: sslState.reject_unauthorized,
      minVersion: 'TLSv1.2',
      ...(sslState.ca_bundle_pem ? { ca: sslState.ca_bundle_pem } : {}),
      ...(sslState.reject_unauthorized && !sslState.verify_hostname
        ? { checkServerIdentity: () => undefined }
        : {}),
    };
  }

  return {
    connectionString: DATABASE_URL,
    ssl,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 5_000,
    idle_in_transaction_session_timeout: 5_000,
    application_name: 'relaywa_api',
  };
}

export function getDbSslRuntimeStatus(): {
  engine: 'postgres' | 'sqlite';
  state: EffectiveDbSslState;
} {
  return {
    engine: pgPool ? 'postgres' : 'sqlite',
    state: resolveEffectiveDbSslState(DATABASE_URL),
  };
}

export async function reloadPgPoolWithSslState(): Promise<{
  reloaded: boolean;
  engine: 'postgres' | 'sqlite';
  test_ok: boolean;
  error?: string;
  state: EffectiveDbSslState;
}> {
  const state = resolveEffectiveDbSslState(DATABASE_URL);
  if (!DATABASE_URL || !pgPool) {
    return {
      reloaded: false,
      engine: pgPool ? 'postgres' : 'sqlite',
      test_ok: true,
      state,
    };
  }

  const candidateConfig = buildPgPoolConfig();
  const candidatePool = new Pool(candidateConfig);
  try {
    await candidatePool.query('SELECT 1');
    const previousPool = pgPool;
    pgPool = candidatePool;
    await previousPool.end().catch(() => {});
    return {
      reloaded: true,
      engine: 'postgres',
      test_ok: true,
      state,
    };
  } catch (err) {
    await candidatePool.end().catch(() => {});
    return {
      reloaded: false,
      engine: 'postgres',
      test_ok: false,
      error: err instanceof Error ? err.message : 'TLS handshake with PostgreSQL failed.',
      state,
    };
  }
}

export async function initDatabase(): Promise<{ engine: 'postgres' | 'sqlite'; sslActive: boolean }> {
  if (DATABASE_URL) {
    const config = buildPgPoolConfig();
    pgPool = new Pool(config);
    const schemaPath = path.resolve(process.cwd(), 'backend/schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await scopedQuery(pgPool, schemaSql);
    if (tenantRlsEnabled) {
      if (process.env.TENANT_RLS_AUTO_PROVISION === 'true') {
        await pgPool.query(fs.readFileSync(path.resolve(process.cwd(), 'backend/tenant-rls.sql'), 'utf8'));
      }
      await verifyTenantRole(pgPool);
    }
    await scopedQuery(pgPool, 'ALTER TABLE users ADD COLUMN IF NOT EXISTS supabase_uid TEXT UNIQUE;');
    await scopedQuery(pgPool, 'CREATE INDEX IF NOT EXISTS idx_users_supabase_uid ON users (supabase_uid);');
    if (process.env.NODE_ENV !== 'production') await seedDemoDataPg(pgPool);
    return { engine: 'postgres', sslActive: Boolean(config.ssl) };
  }

  if (process.env.NODE_ENV === 'production' || tenantRlsEnabled) throw new Error('PostgreSQL required');
  const dataDir = path.resolve(process.cwd(), '.data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'relaywa.db');
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');
  sqliteDb.exec('PRAGMA busy_timeout = 5000;');

  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      supabase_uid TEXT,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'USER',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      plan_code TEXT NOT NULL DEFAULT 'FREE',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      max_devices INTEGER NOT NULL DEFAULT 1,
      monthly_message_limit INTEGER NOT NULL DEFAULT 100,
      messages_used_this_cycle INTEGER NOT NULL DEFAULT 0,
      cycle_reset_at TEXT NOT NULL,
      ai_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whatsapp_devices (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      gowa_device_id TEXT NOT NULL UNIQUE,
      channel_type TEXT NOT NULL DEFAULT 'WHATSAPP_GOWA',
      channel_config TEXT NOT NULL DEFAULT '',
      phone_number TEXT,
      connection_status TEXT NOT NULL DEFAULT 'DISCONNECTED',
      bot_active INTEGER NOT NULL DEFAULT 0,
      welcome_message TEXT NOT NULL DEFAULT '',
      system_prompt TEXT NOT NULL DEFAULT '',
      keyword_rules TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES whatsapp_devices(id) ON DELETE CASCADE,
      recipient_phone TEXT NOT NULL,
      direction TEXT NOT NULL,
      status TEXT NOT NULL,
      message_preview TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_jti_hash TEXT NOT NULL UNIQUE,
      refresh_token_hash TEXT NOT NULL UNIQUE,
      ip_hash TEXT NOT NULL,
      user_agent_summary TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS plan_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      requested_plan TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      user_note TEXT NOT NULL DEFAULT '',
      admin_note TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS webhook_idempotency (
      idempotency_key TEXT PRIMARY KEY,
      gowa_device_id TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      config_enc TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS followup_rules (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      trigger_type TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      device_id TEXT DEFAULT '',
      delay_hours INTEGER NOT NULL DEFAULT 0,
      message_template TEXT NOT NULL DEFAULT '',
      include_payment_modes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE (user_id, trigger_type)
    );

    CREATE TABLE IF NOT EXISTS customer_followups (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      device_id TEXT NOT NULL REFERENCES whatsapp_devices(id) ON DELETE CASCADE,
      trigger_type TEXT NOT NULL,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_contact TEXT NOT NULL,
      order_id TEXT NOT NULL DEFAULT '',
      product_name TEXT NOT NULL DEFAULT '',
      amount_display TEXT NOT NULL DEFAULT '',
      currency_code TEXT NOT NULL DEFAULT '',
      outbound_message_id TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      custom_payment_note TEXT NOT NULL DEFAULT '',
      custom_qr_data_url TEXT NOT NULL DEFAULT '',
      custom_payment_link TEXT NOT NULL DEFAULT '',
      selected_payment_modes TEXT NOT NULL DEFAULT '[]',
      customer_feedback TEXT NOT NULL DEFAULT '',
      last_message_sent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS inbound_delivery (
      device_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      state TEXT NOT NULL,
      payload_enc TEXT NOT NULL DEFAULT '',
      reply_enc TEXT NOT NULL DEFAULT '',
      provider_message_id TEXT,
      reason_code TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (device_id, message_id)
    );
  `);

  // Safe migration for pre-existing local SQLite databases
  const userCols = sqliteDb.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const colNames = new Set(userCols.map((c) => c.name));
  if (!colNames.has('role')) {
    sqliteDb.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'USER';");
  }
  if (!colNames.has('failed_login_attempts')) {
    sqliteDb.exec('ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0;');
  }
  if (!colNames.has('locked_until')) {
    sqliteDb.exec('ALTER TABLE users ADD COLUMN locked_until TEXT;');
  }
  if (!colNames.has('supabase_uid')) {
    sqliteDb.exec('ALTER TABLE users ADD COLUMN supabase_uid TEXT;');
  }
  sqliteDb.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_supabase_uid ON users (supabase_uid);');

  const devCols = sqliteDb.prepare('PRAGMA table_info(whatsapp_devices)').all() as Array<{ name: string }>;
  const devColNames = new Set(devCols.map((c) => c.name));
  if (!devColNames.has('channel_type')) {
    sqliteDb.exec("ALTER TABLE whatsapp_devices ADD COLUMN channel_type TEXT NOT NULL DEFAULT 'WHATSAPP_GOWA';");
  }
  if (!devColNames.has('channel_config')) {
    sqliteDb.exec("ALTER TABLE whatsapp_devices ADD COLUMN channel_config TEXT NOT NULL DEFAULT '';");
  }

  const followupCols = sqliteDb.prepare('PRAGMA table_info(customer_followups)').all() as Array<{ name: string }>;
  const followupColNames = new Set(followupCols.map((c) => c.name));
  if (!followupColNames.has('currency_code')) {
    sqliteDb.exec("ALTER TABLE customer_followups ADD COLUMN currency_code TEXT NOT NULL DEFAULT '';");
  }
  if (!followupColNames.has('outbound_message_id')) {
    sqliteDb.exec("ALTER TABLE customer_followups ADD COLUMN outbound_message_id TEXT NOT NULL DEFAULT '';");
  }

  await seedDemoDataSqlite(sqliteDb);
  return { engine: 'sqlite', sslActive: false };
}

async function seedDemoDataPg(pool: pg.Pool): Promise<void> {
  const existing = await pool.query('SELECT COUNT(*)::int AS total FROM users');
  if (existing.rows[0].total > 0) return;

  const demoEmail = 'demo@relaywa.app';
  const passwordHash = await hashPasswordScrypt('RelayDemo#2026!');
  const resetAt = new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString();

  const userRes = await pool.query(
    `INSERT INTO users (email, password_hash, name)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [demoEmail, passwordHash, 'Maya Lin']
  );
  const userId = userRes.rows[0].id;

  await pool.query(
    `INSERT INTO subscriptions (user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled)
     VALUES ($1, 'FREE', 'ACTIVE', 1, 100, 84, $2, false)`,
    [userId, resetAt]
  );

  const rules: KeywordRule[] = [
    {
      id: 'rule-pricing',
      trigger: 'pricing',
      reply: 'Our Pro plan is $29/mo for 2 WhatsApp numbers, 2,500 replies, and AI Agent support.',
      matchType: 'contains',
    },
    {
      id: 'rule-hours',
      trigger: 'hours',
      reply: 'Support hours are Mon-Fri 09:00-18:00 PT. Leave your order ID and our team will respond shortly.',
      matchType: 'contains',
    },
  ];

  const devRes = await pool.query(
    `INSERT INTO whatsapp_devices (user_id, gowa_device_id, phone_number, connection_status, bot_active, keyword_rules)
     VALUES ($1, 'acme-support-01', '+14158904412', 'CONNECTED', true, $2::jsonb)
     RETURNING id`,
    [userId, JSON.stringify(rules)]
  );
  const deviceId = devRes.rows[0].id;

  const sampleLogs = [
    { phone: '+14153019821', dir: 'OUTBOUND', status: 'SENT', preview: 'Keyword "pricing": Our Pro plan is $29/mo...' },
    { phone: '+16504127734', dir: 'OUTBOUND', status: 'SENT', preview: 'Keyword "hours": Support hours are Mon-Fri...' },
    { phone: '+12125550148', dir: 'OUTBOUND', status: 'SENT', preview: 'Keyword "pricing": Our Pro plan is $29/mo...' },
  ];
  for (const log of sampleLogs) {
    await pool.query(
      `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [userId, deviceId, log.phone, log.dir, log.status, log.preview]
    );
  }

  const demoPaymentProfile = sanitizePaymentProfile({
    business_display_name: 'Maya Crafts Studio',
    allow_customer_choice: true,
    default_currency: 'USD',
    payment_link_enabled: true,
    payment_link_url: 'https://pay.example.com/maya-crafts',
    payment_link_label: 'Pay Online Now',
    upi_enabled: true,
    upi_id: 'mayacrafts@upi',
    upi_payee_name: 'Maya Crafts Studio',
    cod_enabled: true,
    cod_note: 'Cash or UPI at doorstep upon package arrival.',
  });
  await pool.query(
    `INSERT INTO payment_profiles (user_id, config_enc, updated_at) VALUES ($1, $2, NOW())`,
    [userId, encryptField(JSON.stringify(demoPaymentProfile), fieldKey)]
  );

  for (const rule of createDefaultFollowupRules(deviceId)) {
    await pool.query(
      `INSERT INTO followup_rules (user_id, trigger_type, enabled, device_id, delay_hours, message_template, include_payment_modes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, rule.trigger_type, rule.enabled, deviceId, rule.delay_hours, rule.message_template, rule.include_payment_modes]
    );
  }

  await pool.query(
    `INSERT INTO customer_followups (user_id, device_id, trigger_type, customer_name, customer_contact, order_id, product_name, amount_display, status, selected_payment_modes)
     VALUES
     ($1, $2, 'ORDER_DELIVERED', 'Aarav Mehta', '+14155550144', 'ORD-1042', 'Ceramic Pour-Over Set', '$48.00', 'SENT', '[]'::jsonb),
     ($1, $2, 'PAYMENT_REQUEST', 'Elena Torres', '+14155550188', 'ORD-1048', 'Linen Gift Box', '$74.00', 'SCHEDULED', '["payment_link","upi"]'::jsonb)`,
    [userId, deviceId]
  );
}

async function seedDemoDataSqlite(db: DatabaseSync): Promise<void> {
  const row = db.prepare('SELECT COUNT(*) AS total FROM users').get() as { total: number };
  if (row.total > 0) {
    // Ensure demo account password accepts updated strong demo password
    const demoRow = db
      .prepare('SELECT id, password_hash FROM users WHERE email = ? LIMIT 1')
      .get('demo@relaywa.app') as { id: string; password_hash: string } | undefined;
    if (demoRow && !demoRow.password_hash.startsWith('scrypt:v1:')) {
      const upgraded = await hashPasswordScrypt('RelayDemo#2026!');
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(upgraded, demoRow.id);
    }
    return;
  }

  const now = new Date().toISOString();
  const resetAt = new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString();
  const userId = crypto.randomUUID();
  const subId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const passwordHash = await hashPasswordScrypt('RelayDemo#2026!');

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, failed_login_attempts, locked_until, created_at) VALUES (?, ?, ?, ?, 0, NULL, ?)`
  ).run(userId, 'demo@relaywa.app', passwordHash, 'Maya Lin', now);

  db.prepare(
    `INSERT INTO subscriptions (id, user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled, updated_at)
     VALUES (?, ?, 'FREE', 'ACTIVE', 1, 100, 84, ?, 0, ?)`
  ).run(subId, userId, resetAt, now);

  const rules: KeywordRule[] = [
    {
      id: 'rule-pricing',
      trigger: 'pricing',
      reply: 'Our Pro plan is $29/mo for 2 WhatsApp numbers, 2,500 replies, and AI Agent support.',
      matchType: 'contains',
    },
    {
      id: 'rule-hours',
      trigger: 'hours',
      reply: 'Support hours are Mon-Fri 09:00-18:00 PT. Leave your order ID and our team will respond shortly.',
      matchType: 'contains',
    },
  ];

  db.prepare(
    `INSERT INTO whatsapp_devices (id, user_id, gowa_device_id, phone_number, connection_status, bot_active, welcome_message, system_prompt, keyword_rules, created_at, updated_at)
     VALUES (?, ?, 'acme-support-01', '+14158904412', 'CONNECTED', 1, '', '', ?, ?, ?)`
  ).run(deviceId, userId, JSON.stringify(rules), now, now);

  const insertLog = db.prepare(
    `INSERT INTO message_logs (id, user_id, device_id, recipient_phone, direction, status, message_preview, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const sampleLogs = [
    {
      phone: '+14153019821',
      dir: 'OUTBOUND',
      status: 'SENT',
      preview: 'Keyword "pricing": Our Pro plan is $29/mo for 2 WhatsApp numbers...',
      offsetMs: 6 * 60 * 1000,
    },
    {
      phone: '+16504127734',
      dir: 'OUTBOUND',
      status: 'SENT',
      preview: 'Keyword "hours": Support hours are Mon-Fri 09:00-18:00 PT...',
      offsetMs: 22 * 60 * 1000,
    },
    {
      phone: '+12125550148',
      dir: 'OUTBOUND',
      status: 'SENT',
      preview: 'Keyword "pricing": Our Pro plan is $29/mo for 2 WhatsApp numbers...',
      offsetMs: 55 * 60 * 1000,
    },
  ];

  for (const l of sampleLogs) {
    insertLog.run(
      crypto.randomUUID(),
      userId,
      deviceId,
      l.phone,
      l.dir,
      l.status,
      l.preview,
      new Date(Date.now() - l.offsetMs).toISOString()
    );
  }

  const demoPaymentProfile = sanitizePaymentProfile({
    business_display_name: 'Maya Crafts Studio',
    allow_customer_choice: true,
    default_currency: 'USD',
    payment_link_enabled: true,
    payment_link_url: 'https://pay.example.com/maya-crafts',
    payment_link_label: 'Pay Online Now',
    upi_enabled: true,
    upi_id: 'mayacrafts@upi',
    upi_payee_name: 'Maya Crafts Studio',
    cod_enabled: true,
    cod_note: 'Cash or UPI at doorstep upon package arrival.',
  });
  db.prepare(
    `INSERT OR IGNORE INTO payment_profiles (user_id, config_enc, updated_at) VALUES (?, ?, ?)`
  ).run(userId, encryptField(JSON.stringify(demoPaymentProfile), fieldKey), now);

  const insertRule = db.prepare(
    `INSERT OR IGNORE INTO followup_rules (id, user_id, trigger_type, enabled, device_id, delay_hours, message_template, include_payment_modes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const rule of createDefaultFollowupRules(deviceId)) {
    insertRule.run(
      crypto.randomUUID(),
      userId,
      rule.trigger_type,
      rule.enabled ? 1 : 0,
      deviceId,
      rule.delay_hours,
      rule.message_template,
      rule.include_payment_modes ? 1 : 0,
      now
    );
  }

  const insertFollowup = db.prepare(
    `INSERT INTO customer_followups (
       id, user_id, device_id, trigger_type, customer_name, customer_contact, order_id, product_name,
       amount_display, status, custom_payment_note, custom_qr_data_url, custom_payment_link, selected_payment_modes,
       customer_feedback, last_message_sent, created_at, sent_at, completed_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', ?, '', '', ?, ?, NULL)`
  );
  insertFollowup.run(
    crypto.randomUUID(),
    userId,
    deviceId,
    'ORDER_DELIVERED',
    'Aarav Mehta',
    '+14155550144',
    'ORD-1042',
    'Ceramic Pour-Over Set',
    '$48.00',
    'SENT',
    '[]',
    now,
    now
  );
  insertFollowup.run(
    crypto.randomUUID(),
    userId,
    deviceId,
    'PAYMENT_REQUEST',
    'Elena Torres',
    '+14155550188',
    'ORD-1048',
    'Linen Gift Box',
    '$74.00',
    'SCHEDULED',
    '["payment_link","upi"]',
    now,
    null
  );
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT id, email, name, role, password_hash, failed_login_attempts, locked_until, created_at FROM users WHERE email = $1 LIMIT 1',
      [email]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: (r.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
      password_hash: String(r.password_hash),
      failed_login_attempts: Number(r.failed_login_attempts || 0),
      locked_until: r.locked_until ? new Date(String(r.locked_until)).toISOString() : null,
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }
  const row = sqliteDb!
    .prepare(
      'SELECT id, email, name, role, password_hash, failed_login_attempts, locked_until, created_at FROM users WHERE email = ? LIMIT 1'
    )
    .get(email) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: (row.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
    password_hash: String(row.password_hash),
    failed_login_attempts: Number(row.failed_login_attempts || 0),
    locked_until: row.locked_until ? String(row.locked_until) : null,
    created_at: String(row.created_at),
  };
}

export async function findUserById(
  userId: string
): Promise<Omit<UserRecord, 'password_hash' | 'failed_login_attempts' | 'locked_until'> | null> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT id, email, name, role, created_at FROM users WHERE id = $1 LIMIT 1',
      [userId]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      role: (r.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }
  const row = sqliteDb!
    .prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ? LIMIT 1')
    .get(userId) as { id: string; email: string; name: string; role: string; created_at: string } | undefined;
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role === 'ADMIN' ? 'ADMIN' : 'USER',
    created_at: row.created_at,
  };
}

export async function recordFailedLoginAttempt(
  userId: string,
  maxAttempts = 5,
  lockMinutes = 15
): Promise<{ attempts: number; lockedUntil: string | null }> {
  const lockIso = new Date(Date.now() + lockMinutes * 60 * 1000).toISOString();

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `UPDATE users
       SET failed_login_attempts = failed_login_attempts + 1,
           locked_until = CASE
             WHEN failed_login_attempts + 1 >= $2 THEN $3::timestamptz
             ELSE locked_until
           END
       WHERE id = $1
       RETURNING failed_login_attempts, locked_until`,
      [userId, maxAttempts, lockIso]
    );
    const r = res.rows[0];
    return {
      attempts: Number(r.failed_login_attempts),
      lockedUntil: r.locked_until ? new Date(String(r.locked_until)).toISOString() : null,
    };
  }

  const db = sqliteDb!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const cur = db
      .prepare('SELECT failed_login_attempts FROM users WHERE id = ? LIMIT 1')
      .get(userId) as { failed_login_attempts: number } | undefined;
    const nextAttempts = Number(cur?.failed_login_attempts || 0) + 1;
    const nextLock = nextAttempts >= maxAttempts ? lockIso : null;
    db.prepare(
      'UPDATE users SET failed_login_attempts = ?, locked_until = COALESCE(?, locked_until) WHERE id = ?'
    ).run(nextAttempts, nextLock, userId);
    db.exec('COMMIT');
    return { attempts: nextAttempts, lockedUntil: nextLock };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function resetLoginAttempts(userId: string, upgradedHash?: string): Promise<void> {
  if (pgPool) {
    if (upgradedHash) {
      await scopedQuery(pgPool,
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, password_hash = $2 WHERE id = $1',
        [userId, upgradedHash]
      );
    } else {
      await scopedQuery(pgPool,
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1',
        [userId]
      );
    }
    return;
  }

  if (upgradedHash) {
    sqliteDb!
      .prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL, password_hash = ? WHERE id = ?')
      .run(upgradedHash, userId);
  } else {
    sqliteDb!
      .prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?')
      .run(userId);
  }
}

export async function createUserWithFreeSubscription(
  email: string,
  passwordHash: string,
  name: string,
  role: UserRole = 'USER'
): Promise<{
  user: Omit<UserRecord, 'password_hash' | 'failed_login_attempts' | 'locked_until'>;
  subscription: SubscriptionRecord;
}> {
  const initialPlan = role === 'ADMIN' ? PLAN_DEFINITIONS.BUSINESS : PLAN_DEFINITIONS.FREE;
  const now = new Date().toISOString();
  const resetAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  if (pgPool) {
    const client = await scopedConnect(pgPool);
    try {
      await client.query('BEGIN');
      const userRes = await client.query(
        `INSERT INTO users (email, password_hash, name, role)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, name, role, created_at`,
        [email, passwordHash, name, role]
      );
      const u = userRes.rows[0];
      const subRes = await client.query(
        `INSERT INTO subscriptions (user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled)
         VALUES ($1, $2, 'ACTIVE', $3, $4, 0, $5, $6)
         RETURNING *`,
        [
          u.id,
          initialPlan.plan_code,
          initialPlan.max_devices,
          initialPlan.monthly_message_limit,
          resetAt,
          initialPlan.ai_enabled,
        ]
      );
      await client.query('COMMIT');
      return {
        user: {
          id: String(u.id),
          email: String(u.email),
          name: String(u.name),
          role: (u.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
          created_at: new Date(String(u.created_at)).toISOString(),
        },
        subscription: mapPgSubscription(subRes.rows[0]),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db = sqliteDb!;
  const userId = crypto.randomUUID();
  const subId = crypto.randomUUID();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO users (id, email, password_hash, name, role, failed_login_attempts, locked_until, created_at) VALUES (?, ?, ?, ?, ?, 0, NULL, ?)`
    ).run(userId, email, passwordHash, name, role, now);

    db.prepare(
      `INSERT INTO subscriptions (id, user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled, updated_at)
       VALUES (?, ?, ?, 'ACTIVE', ?, ?, 0, ?, ?, ?)`
    ).run(
      subId,
      userId,
      initialPlan.plan_code,
      initialPlan.max_devices,
      initialPlan.monthly_message_limit,
      resetAt,
      initialPlan.ai_enabled ? 1 : 0,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const sub = await getSubscriptionByUserId(userId);
  return {
    user: { id: userId, email, name, role, created_at: now },
    subscription: sub!,
  };
}

export async function upsertSupabaseUser(params: {
  supabaseUid: string;
  email: string;
  name: string;
  emailVerified: boolean;
}): Promise<{
  user: Omit<UserRecord, 'password_hash' | 'failed_login_attempts' | 'locked_until'>;
  subscription: SubscriptionRecord;
  isNew: boolean;
}> {
  const email = params.email.trim().toLowerCase();
  const displayName = (params.name || email.split('@')[0] || 'Workspace User').trim().slice(0, 120);

  if (pgPool) {
    const byUid = await scopedQuery(pgPool,
      'SELECT id, email, name, role, created_at FROM users WHERE supabase_uid = $1 LIMIT 1',
      [params.supabaseUid]
    );
    if (byUid.rowCount && byUid.rowCount > 0) {
      const r = byUid.rows[0];
      const user = {
        id: String(r.id),
        email: String(r.email),
        name: String(r.name),
        role: (r.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
        created_at: new Date(String(r.created_at)).toISOString(),
      };
      const sub = await getSubscriptionByUserId(user.id);
      return { user, subscription: sub!, isNew: false };
    }

    const byEmail = await scopedQuery(pgPool,
      'SELECT id, email, name, role, created_at FROM users WHERE email = $1 LIMIT 1',
      [email]
    );
    if (byEmail.rowCount && byEmail.rowCount > 0) {
      if (!params.emailVerified) {
        throw new Error('SUPABASE_EMAIL_UNVERIFIED_CONFLICT');
      }
      const r = byEmail.rows[0];
      await scopedQuery(pgPool, 'UPDATE users SET supabase_uid = $2 WHERE id = $1', [r.id, params.supabaseUid]);
      const user = {
        id: String(r.id),
        email: String(r.email),
        name: String(r.name),
        role: (r.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
        created_at: new Date(String(r.created_at)).toISOString(),
      };
      const sub = await getSubscriptionByUserId(user.id);
      return { user, subscription: sub!, isNew: false };
    }

    const initialPlan = PLAN_DEFINITIONS.FREE;
    const resetAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const client = await scopedConnect(pgPool);
    try {
      await client.query('BEGIN');
      const userRes = await client.query(
        `INSERT INTO users (email, supabase_uid, password_hash, name, role)
         VALUES ($1, $2, 'supabase:managed', $3, 'USER')
         RETURNING id, email, name, role, created_at`,
        [email, params.supabaseUid, displayName]
      );
      const u = userRes.rows[0];
      const subRes = await client.query(
        `INSERT INTO subscriptions (user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled)
         VALUES ($1, $2, 'ACTIVE', $3, $4, 0, $5, $6)
         RETURNING *`,
        [
          u.id,
          initialPlan.plan_code,
          initialPlan.max_devices,
          initialPlan.monthly_message_limit,
          resetAt,
          initialPlan.ai_enabled,
        ]
      );
      await client.query('COMMIT');
      return {
        user: {
          id: String(u.id),
          email: String(u.email),
          name: String(u.name),
          role: 'USER',
          created_at: new Date(String(u.created_at)).toISOString(),
        },
        subscription: mapPgSubscription(subRes.rows[0]),
        isNew: true,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db = sqliteDb!;
  const byUid = db
    .prepare('SELECT id, email, name, role, created_at FROM users WHERE supabase_uid = ? LIMIT 1')
    .get(params.supabaseUid) as { id: string; email: string; name: string; role: string; created_at: string } | undefined;

  if (byUid) {
    const user = {
      id: byUid.id,
      email: byUid.email,
      name: byUid.name,
      role: (byUid.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
      created_at: byUid.created_at,
    };
    const sub = await getSubscriptionByUserId(user.id);
    return { user, subscription: sub!, isNew: false };
  }

  const byEmail = db
    .prepare('SELECT id, email, name, role, created_at FROM users WHERE email = ? LIMIT 1')
    .get(email) as { id: string; email: string; name: string; role: string; created_at: string } | undefined;

  if (byEmail) {
    if (!params.emailVerified) {
      throw new Error('SUPABASE_EMAIL_UNVERIFIED_CONFLICT');
    }
    db.prepare('UPDATE users SET supabase_uid = ? WHERE id = ?').run(params.supabaseUid, byEmail.id);
    const user = {
      id: byEmail.id,
      email: byEmail.email,
      name: byEmail.name,
      role: (byEmail.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
      created_at: byEmail.created_at,
    };
    const sub = await getSubscriptionByUserId(user.id);
    return { user, subscription: sub!, isNew: false };
  }

  const initialPlan = PLAN_DEFINITIONS.FREE;
  const now = new Date().toISOString();
  const resetAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const userId = crypto.randomUUID();
  const subId = crypto.randomUUID();

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO users (id, email, supabase_uid, password_hash, name, role, failed_login_attempts, locked_until, created_at)
       VALUES (?, ?, ?, 'supabase:managed', ?, 'USER', 0, NULL, ?)`
    ).run(userId, email, params.supabaseUid, displayName, now);

    db.prepare(
      `INSERT INTO subscriptions (id, user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled, updated_at)
       VALUES (?, ?, ?, 'ACTIVE', ?, ?, 0, ?, ?, ?)`
    ).run(
      subId,
      userId,
      initialPlan.plan_code,
      initialPlan.max_devices,
      initialPlan.monthly_message_limit,
      resetAt,
      initialPlan.ai_enabled ? 1 : 0,
      now
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const sub = await getSubscriptionByUserId(userId);
  return {
    user: { id: userId, email, name: displayName, role: 'USER', created_at: now },
    subscription: sub!,
    isNew: true,
  };
}

export async function hasAnyAdmin(): Promise<boolean> {
  if (pgPool) {
    const res = await scopedQuery(pgPool, "SELECT 1 FROM users WHERE role = 'ADMIN' LIMIT 1");
    return (res.rowCount || 0) > 0;
  }
  const row = sqliteDb!.prepare("SELECT 1 AS found FROM users WHERE role = 'ADMIN' LIMIT 1").get();
  return Boolean(row);
}

export async function createPlanRequest(
  userId: string,
  requestedPlan: 'PRO' | 'BUSINESS',
  userNote: string
): Promise<PlanRequestRecord> {
  const now = new Date().toISOString();
  if (pgPool) {
    const existing = await scopedQuery(pgPool,
      "SELECT id FROM plan_requests WHERE user_id = $1 AND status = 'PENDING' LIMIT 1",
      [userId]
    );
    if ((existing.rowCount || 0) > 0) {
      throw new Error('PENDING_REQUEST_EXISTS');
    }
    const res = await scopedQuery(pgPool,
      `INSERT INTO plan_requests (user_id, requested_plan, status, user_note)
       VALUES ($1, $2, 'PENDING', $3)
       RETURNING *`,
      [userId, requestedPlan, userNote.slice(0, 500)]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      user_id: String(r.user_id),
      requested_plan: r.requested_plan as 'PRO' | 'BUSINESS',
      status: r.status as PlanRequestStatus,
      user_note: String(r.user_note || ''),
      admin_note: String(r.admin_note || ''),
      reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
      created_at: new Date(String(r.created_at)).toISOString(),
      reviewed_at: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
    };
  }

  const existing = sqliteDb!
    .prepare("SELECT id FROM plan_requests WHERE user_id = ? AND status = 'PENDING' LIMIT 1")
    .get(userId);
  if (existing) {
    throw new Error('PENDING_REQUEST_EXISTS');
  }

  const id = crypto.randomUUID();
  sqliteDb!
    .prepare(
      `INSERT INTO plan_requests (id, user_id, requested_plan, status, user_note, admin_note, reviewed_by, created_at, reviewed_at)
       VALUES (?, ?, ?, 'PENDING', ?, '', NULL, ?, NULL)`
    )
    .run(id, userId, requestedPlan, userNote.slice(0, 500), now);

  return {
    id,
    user_id: userId,
    requested_plan: requestedPlan,
    status: 'PENDING',
    user_note: userNote.slice(0, 500),
    admin_note: '',
    reviewed_by: null,
    created_at: now,
    reviewed_at: null,
  };
}

export async function listUserPlanRequests(userId: string): Promise<PlanRequestRecord[]> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT * FROM plan_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20',
      [userId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      requested_plan: r.requested_plan as 'PRO' | 'BUSINESS',
      status: r.status as PlanRequestStatus,
      user_note: String(r.user_note || ''),
      admin_note: String(r.admin_note || ''),
      reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
      created_at: new Date(String(r.created_at)).toISOString(),
      reviewed_at: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
    }));
  }

  const rows = sqliteDb!
    .prepare('SELECT * FROM plan_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(userId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    requested_plan: r.requested_plan as 'PRO' | 'BUSINESS',
    status: r.status as PlanRequestStatus,
    user_note: String(r.user_note || ''),
    admin_note: String(r.admin_note || ''),
    reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
    created_at: String(r.created_at),
    reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
  }));
}

export async function cancelPlanRequest(requestId: string, userId: string): Promise<boolean> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      "DELETE FROM plan_requests WHERE id = $1 AND user_id = $2 AND status = 'PENDING'",
      [requestId, userId]
    );
    return (res.rowCount || 0) > 0;
  }
  const info = sqliteDb!
    .prepare("DELETE FROM plan_requests WHERE id = ? AND user_id = ? AND status = 'PENDING'")
    .run(requestId, userId);
  return Number(info.changes || 0) > 0;
}

export async function listAllPlanRequestsForAdmin(): Promise<PlanRequestRecord[]> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT pr.*, u.email AS user_email, u.name AS user_name,
              s.plan_code AS current_plan, s.messages_used_this_cycle, s.monthly_message_limit,
              (SELECT COUNT(*)::int FROM whatsapp_devices d WHERE d.user_id = u.id) AS device_count
       FROM plan_requests pr
       JOIN users u ON u.id = pr.user_id
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ORDER BY CASE WHEN pr.status = 'PENDING' THEN 0 ELSE 1 END, pr.created_at DESC
       LIMIT 100`
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      user_email: String(r.user_email),
      user_name: String(r.user_name),
      current_plan: (r.current_plan || 'FREE') as PlanCode,
      messages_used_this_cycle: Number(r.messages_used_this_cycle || 0),
      monthly_message_limit: Number(r.monthly_message_limit || 100),
      device_count: Number(r.device_count || 0),
      requested_plan: r.requested_plan as 'PRO' | 'BUSINESS',
      status: r.status as PlanRequestStatus,
      user_note: String(r.user_note || ''),
      admin_note: String(r.admin_note || ''),
      reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
      created_at: new Date(String(r.created_at)).toISOString(),
      reviewed_at: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
    }));
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT pr.*, u.email AS user_email, u.name AS user_name,
              s.plan_code AS current_plan, s.messages_used_this_cycle, s.monthly_message_limit,
              (SELECT COUNT(*) FROM whatsapp_devices d WHERE d.user_id = u.id) AS device_count
       FROM plan_requests pr
       JOIN users u ON u.id = pr.user_id
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ORDER BY CASE WHEN pr.status = 'PENDING' THEN 0 ELSE 1 END, pr.created_at DESC
       LIMIT 100`
    )
    .all() as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    user_email: String(r.user_email),
    user_name: String(r.user_name),
    current_plan: (r.current_plan || 'FREE') as PlanCode,
    messages_used_this_cycle: Number(r.messages_used_this_cycle || 0),
    monthly_message_limit: Number(r.monthly_message_limit || 100),
    device_count: Number(r.device_count || 0),
    requested_plan: r.requested_plan as 'PRO' | 'BUSINESS',
    status: r.status as PlanRequestStatus,
    user_note: String(r.user_note || ''),
    admin_note: String(r.admin_note || ''),
    reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
    created_at: String(r.created_at),
    reviewed_at: r.reviewed_at ? String(r.reviewed_at) : null,
  }));
}

export async function reviewPlanRequest(params: {
  requestId: string;
  adminUserId: string;
  decision: 'APPROVED' | 'REJECTED';
  adminNote: string;
}): Promise<PlanRequestRecord | null> {
  const now = new Date().toISOString();

  if (pgPool) {
    const client = await scopedConnect(pgPool);
    try {
      await client.query('BEGIN');
      const reqRes = await client.query(
        "SELECT * FROM plan_requests WHERE id = $1 AND status = 'PENDING' FOR UPDATE",
        [params.requestId]
      );
      if (reqRes.rowCount === 0) {
        await client.query('ROLLBACK');
        return null;
      }
      const pr = reqRes.rows[0];
      const updRes = await client.query(
        `UPDATE plan_requests
         SET status = $2, admin_note = $3, reviewed_by = $4, reviewed_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [params.requestId, params.decision, params.adminNote.slice(0, 500), params.adminUserId]
      );

      if (params.decision === 'APPROVED') {
        const plan = PLAN_DEFINITIONS[pr.requested_plan as 'PRO' | 'BUSINESS'];
        await client.query(
          `UPDATE subscriptions
           SET plan_code = $2, status = 'ACTIVE', max_devices = $3,
               monthly_message_limit = $4, ai_enabled = $5, updated_at = NOW()
           WHERE user_id = $1`,
          [pr.user_id, plan.plan_code, plan.max_devices, plan.monthly_message_limit, plan.ai_enabled]
        );
      }

      await client.query('COMMIT');
      const r = updRes.rows[0];
      return {
        id: String(r.id),
        user_id: String(r.user_id),
        requested_plan: r.requested_plan as 'PRO' | 'BUSINESS',
        status: r.status as PlanRequestStatus,
        user_note: String(r.user_note || ''),
        admin_note: String(r.admin_note || ''),
        reviewed_by: r.reviewed_by ? String(r.reviewed_by) : null,
        created_at: new Date(String(r.created_at)).toISOString(),
        reviewed_at: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db = sqliteDb!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const pr = db
      .prepare("SELECT * FROM plan_requests WHERE id = ? AND status = 'PENDING' LIMIT 1")
      .get(params.requestId) as Record<string, unknown> | undefined;
    if (!pr) {
      db.exec('ROLLBACK');
      return null;
    }

    db.prepare(
      `UPDATE plan_requests SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?`
    ).run(params.decision, params.adminNote.slice(0, 500), params.adminUserId, now, params.requestId);

    if (params.decision === 'APPROVED') {
      const plan = PLAN_DEFINITIONS[pr.requested_plan as 'PRO' | 'BUSINESS'];
      db.prepare(
        `UPDATE subscriptions
         SET plan_code = ?, status = 'ACTIVE', max_devices = ?,
             monthly_message_limit = ?, ai_enabled = ?, updated_at = ?
         WHERE user_id = ?`
      ).run(
        plan.plan_code,
        plan.max_devices,
        plan.monthly_message_limit,
        plan.ai_enabled ? 1 : 0,
        now,
        String(pr.user_id)
      );
    }

    db.exec('COMMIT');
    return {
      id: String(pr.id),
      user_id: String(pr.user_id),
      requested_plan: pr.requested_plan as 'PRO' | 'BUSINESS',
      status: params.decision,
      user_note: String(pr.user_note || ''),
      admin_note: params.adminNote.slice(0, 500),
      reviewed_by: params.adminUserId,
      created_at: String(pr.created_at),
      reviewed_at: now,
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function listAllTenantsForAdmin(): Promise<
  Array<{
    id: string;
    name: string;
    email: string;
    role: UserRole;
    plan_code: PlanCode;
    messages_used: number;
    monthly_limit: number;
    device_count: number;
    max_devices: number;
    created_at: string;
  }>
> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT u.id, u.name, u.email, u.role, u.created_at,
              s.plan_code, s.messages_used_this_cycle, s.monthly_message_limit, s.max_devices,
              (SELECT COUNT(*)::int FROM whatsapp_devices d WHERE d.user_id = u.id) AS device_count
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ORDER BY u.created_at DESC
       LIMIT 100`
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      email: String(r.email),
      role: (r.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
      plan_code: (r.plan_code || 'FREE') as PlanCode,
      messages_used: Number(r.messages_used_this_cycle || 0),
      monthly_limit: Number(r.monthly_message_limit || 100),
      device_count: Number(r.device_count || 0),
      max_devices: Number(r.max_devices || 1),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.created_at,
              s.plan_code, s.messages_used_this_cycle, s.monthly_message_limit, s.max_devices,
              (SELECT COUNT(*) FROM whatsapp_devices d WHERE d.user_id = u.id) AS device_count
       FROM users u
       LEFT JOIN subscriptions s ON s.user_id = u.id
       ORDER BY u.created_at DESC
       LIMIT 100`
    )
    .all() as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    email: String(r.email),
    role: (r.role === 'ADMIN' ? 'ADMIN' : 'USER') as UserRole,
    plan_code: (r.plan_code || 'FREE') as PlanCode,
    messages_used: Number(r.messages_used_this_cycle || 0),
    monthly_limit: Number(r.monthly_message_limit || 100),
    device_count: Number(r.device_count || 0),
    max_devices: Number(r.max_devices || 1),
    created_at: String(r.created_at),
  }));
}

// ============================================================================
// Revocable Server-Side Sessions & Rotation
// ============================================================================

export async function createSessionRecord(params: {
  userId: string;
  jti: string;
  refreshToken: string;
  ipHash: string;
  userAgentSummary: string;
  expiresAtIso: string;
}): Promise<UserSessionRecord> {
  const now = new Date().toISOString();
  const jtiHash = sha256Hex(params.jti);
  const refreshHash = sha256Hex(params.refreshToken);

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `INSERT INTO user_sessions (user_id, token_jti_hash, refresh_token_hash, ip_hash, user_agent_summary, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        params.userId,
        jtiHash,
        refreshHash,
        params.ipHash,
        params.userAgentSummary.slice(0, 120),
        params.expiresAtIso,
      ]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      user_id: String(r.user_id),
      token_jti_hash: String(r.token_jti_hash),
      refresh_token_hash: String(r.refresh_token_hash),
      ip_hash: String(r.ip_hash),
      user_agent_summary: String(r.user_agent_summary || ''),
      expires_at: new Date(String(r.expires_at)).toISOString(),
      revoked_at: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
      created_at: new Date(String(r.created_at)).toISOString(),
      last_seen_at: new Date(String(r.last_seen_at)).toISOString(),
    };
  }

  const id = crypto.randomUUID();
  sqliteDb!
    .prepare(
      `INSERT INTO user_sessions (id, user_id, token_jti_hash, refresh_token_hash, ip_hash, user_agent_summary, expires_at, revoked_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .run(
      id,
      params.userId,
      jtiHash,
      refreshHash,
      params.ipHash,
      params.userAgentSummary.slice(0, 120),
      params.expiresAtIso,
      now,
      now
    );

  return {
    id,
    user_id: params.userId,
    token_jti_hash: jtiHash,
    refresh_token_hash: refreshHash,
    ip_hash: params.ipHash,
    user_agent_summary: params.userAgentSummary.slice(0, 120),
    expires_at: params.expiresAtIso,
    revoked_at: null,
    created_at: now,
    last_seen_at: now,
  };
}

export async function isSessionActiveByJti(jti: string): Promise<boolean> {
  const jtiHash = sha256Hex(jti);
  const nowIso = new Date().toISOString();

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `UPDATE user_sessions
       SET last_seen_at = NOW()
       WHERE token_jti_hash = $1
         AND revoked_at IS NULL
         AND expires_at > NOW()
       RETURNING id`,
      [jtiHash]
    );
    return (res.rowCount || 0) > 0;
  }

  const row = sqliteDb!
    .prepare(
      `SELECT id, expires_at, revoked_at FROM user_sessions WHERE token_jti_hash = ? LIMIT 1`
    )
    .get(jtiHash) as { id: string; expires_at: string; revoked_at: string | null } | undefined;

  if (!row || row.revoked_at !== null || row.expires_at <= nowIso) {
    return false;
  }

  sqliteDb!.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?').run(nowIso, row.id);
  return true;
}

export async function rotateRefreshSession(params: {
  refreshToken: string;
  newJti: string;
  newRefreshToken: string;
  newExpiresAtIso: string;
}): Promise<{ status: 'rotated'; userId: string } | { status: 'reuse_detected'; userId: string } | { status: 'invalid' }> {
  const oldRefreshHash = sha256Hex(params.refreshToken);
  const newJtiHash = sha256Hex(params.newJti);
  const newRefreshHash = sha256Hex(params.newRefreshToken);
  const nowIso = new Date().toISOString();

  if (pgPool) {
    const client = await scopedConnect(pgPool);
    try {
      await client.query('BEGIN');
      const res = await client.query(
        'SELECT id, user_id, revoked_at, expires_at FROM user_sessions WHERE refresh_token_hash = $1 FOR UPDATE',
        [oldRefreshHash]
      );
      if (res.rowCount === 0) {
        await client.query('ROLLBACK');
        return { status: 'invalid' };
      }
      const session = res.rows[0];
      if (session.revoked_at) {
        // Refresh token replay/reuse detected: revoke all sessions for this user
        await client.query(
          'UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL',
          [session.user_id]
        );
        await client.query('COMMIT');
        return { status: 'reuse_detected', userId: String(session.user_id) };
      }
      if (new Date(String(session.expires_at)) <= new Date()) {
        await client.query('ROLLBACK');
        return { status: 'invalid' };
      }

      await client.query(
        `UPDATE user_sessions
         SET token_jti_hash = $2,
             refresh_token_hash = $3,
             expires_at = $4,
             last_seen_at = NOW()
         WHERE id = $1`,
        [session.id, newJtiHash, newRefreshHash, params.newExpiresAtIso]
      );
      await client.query('COMMIT');
      return { status: 'rotated', userId: String(session.user_id) };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db = sqliteDb!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db
      .prepare(
        'SELECT id, user_id, revoked_at, expires_at FROM user_sessions WHERE refresh_token_hash = ? LIMIT 1'
      )
      .get(oldRefreshHash) as
      | { id: string; user_id: string; revoked_at: string | null; expires_at: string }
      | undefined;

    if (!row) {
      db.exec('ROLLBACK');
      return { status: 'invalid' };
    }
    if (row.revoked_at) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
        nowIso,
        row.user_id
      );
      db.exec('COMMIT');
      return { status: 'reuse_detected', userId: row.user_id };
    }
    if (row.expires_at <= nowIso) {
      db.exec('ROLLBACK');
      return { status: 'invalid' };
    }

    db.prepare(
      `UPDATE user_sessions
       SET token_jti_hash = ?, refresh_token_hash = ?, expires_at = ?, last_seen_at = ?
       WHERE id = ?`
    ).run(newJtiHash, newRefreshHash, params.newExpiresAtIso, nowIso, row.id);
    db.exec('COMMIT');
    return { status: 'rotated', userId: row.user_id };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export async function revokeSessionByJti(jti: string): Promise<void> {
  const jtiHash = sha256Hex(jti);
  const nowIso = new Date().toISOString();
  if (pgPool) {
    await scopedQuery(pgPool, 'UPDATE user_sessions SET revoked_at = NOW() WHERE token_jti_hash = $1', [
      jtiHash,
    ]);
    return;
  }
  sqliteDb!
    .prepare('UPDATE user_sessions SET revoked_at = ? WHERE token_jti_hash = ?')
    .run(nowIso, jtiHash);
}

export async function revokeOtherUserSessions(
  userId: string,
  currentJti?: string
): Promise<number> {
  const nowIso = new Date().toISOString();
  const currentHash = currentJti ? sha256Hex(currentJti) : null;

  if (pgPool) {
    const res = currentHash
      ? await scopedQuery(pgPool,
          `UPDATE user_sessions SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL AND token_jti_hash <> $2`,
          [userId, currentHash]
        )
      : await scopedQuery(pgPool,
          `UPDATE user_sessions SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [userId]
        );
    return res.rowCount || 0;
  }

  const info = currentHash
    ? sqliteDb!
        .prepare(
          `UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND token_jti_hash <> ?`
        )
        .run(nowIso, userId, currentHash)
    : sqliteDb!
        .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`)
        .run(nowIso, userId);

  return Number(info.changes || 0);
}

export async function listActiveUserSessions(
  userId: string,
  currentJti?: string
): Promise<
  Array<{
    id: string;
    ip_fingerprint: string;
    user_agent: string;
    created_at: string;
    last_seen_at: string;
    expires_at: string;
    is_current: boolean;
  }>
> {
  const currentHash = currentJti ? sha256Hex(currentJti) : null;
  const nowIso = new Date().toISOString();

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT id, token_jti_hash, ip_hash, user_agent_summary, created_at, last_seen_at, expires_at
       FROM user_sessions
       WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
       ORDER BY last_seen_at DESC`,
      [userId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      ip_fingerprint: String(r.ip_hash).slice(0, 12),
      user_agent: String(r.user_agent_summary || 'Browser Session'),
      created_at: new Date(String(r.created_at)).toISOString(),
      last_seen_at: new Date(String(r.last_seen_at)).toISOString(),
      expires_at: new Date(String(r.expires_at)).toISOString(),
      is_current: currentHash !== null && String(r.token_jti_hash) === currentHash,
    }));
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT id, token_jti_hash, ip_hash, user_agent_summary, created_at, last_seen_at, expires_at
       FROM user_sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY last_seen_at DESC`
    )
    .all(userId, nowIso) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    ip_fingerprint: String(r.ip_hash).slice(0, 12),
    user_agent: String(r.user_agent_summary || 'Browser Session'),
    created_at: String(r.created_at),
    last_seen_at: String(r.last_seen_at),
    expires_at: String(r.expires_at),
    is_current: currentHash !== null && String(r.token_jti_hash) === currentHash,
  }));
}

export async function recordSecurityEvent(params: {
  userId: string | null;
  eventType: string;
  ipHash: string;
  detail: string;
}): Promise<void> {
  const now = new Date().toISOString();
  if (pgPool) {
    await scopedQuery(pgPool,
      `INSERT INTO security_audit_logs (user_id, event_type, ip_hash, detail)
       VALUES ($1, $2, $3, $4)`,
      [params.userId, params.eventType, params.ipHash, params.detail.slice(0, 240)]
    );
    return;
  }
  sqliteDb!
    .prepare(
      `INSERT INTO security_audit_logs (id, user_id, event_type, ip_hash, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      crypto.randomUUID(),
      params.userId,
      params.eventType,
      params.ipHash,
      params.detail.slice(0, 240),
      now
    );
}

export async function listSecurityEvents(userId: string, limit = 50): Promise<SecurityAuditRecord[]> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT id, user_id, event_type, ip_hash, detail, created_at
       FROM security_audit_logs
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      user_id: r.user_id ? String(r.user_id) : null,
      event_type: String(r.event_type),
      ip_hash: String(r.ip_hash),
      detail: String(r.detail || ''),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT id, user_id, event_type, ip_hash, detail, created_at
       FROM security_audit_logs
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    user_id: r.user_id ? String(r.user_id) : null,
    event_type: String(r.event_type),
    ip_hash: String(r.ip_hash),
    detail: String(r.detail || ''),
    created_at: String(r.created_at),
  }));
}

// ============================================================================
// Subscriptions, Devices (with AES-256-GCM encrypted fields), and Atomic Quotas
// ============================================================================

export async function getSubscriptionByUserId(userId: string): Promise<SubscriptionRecord | null> {
  if (pgPool) {
    const res = await scopedQuery(pgPool, 'SELECT * FROM subscriptions WHERE user_id = $1 LIMIT 1', [userId]);
    if (res.rowCount === 0) return null;
    return mapPgSubscription(res.rows[0]);
  }
  const row = sqliteDb!
    .prepare('SELECT * FROM subscriptions WHERE user_id = ? LIMIT 1')
    .get(userId) as Record<string, unknown> | undefined;
  return row ? mapSqliteSubscription(row) : null;
}

export async function countUserDevices(userId: string): Promise<number> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT COUNT(*)::int AS total FROM whatsapp_devices WHERE user_id = $1',
      [userId]
    );
    return Number(res.rows[0].total);
  }
  const row = sqliteDb!
    .prepare('SELECT COUNT(*) AS total FROM whatsapp_devices WHERE user_id = ?')
    .get(userId) as { total: number };
  return Number(row.total);
}

export async function updateSubscriptionPlan(
  userId: string,
  planCode: PlanCode
): Promise<SubscriptionRecord> {
  const plan = PLAN_DEFINITIONS[planCode];
  const now = new Date().toISOString();

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `UPDATE subscriptions
       SET plan_code = $2,
           status = 'ACTIVE',
           max_devices = $3,
           monthly_message_limit = $4,
           ai_enabled = $5,
           updated_at = NOW()
       WHERE user_id = $1
       RETURNING *`,
      [userId, plan.plan_code, plan.max_devices, plan.monthly_message_limit, plan.ai_enabled]
    );
    return mapPgSubscription(res.rows[0]);
  }

  sqliteDb!
    .prepare(
      `UPDATE subscriptions
       SET plan_code = ?,
           status = 'ACTIVE',
           max_devices = ?,
           monthly_message_limit = ?,
           ai_enabled = ?,
           updated_at = ?
       WHERE user_id = ?`
    )
    .run(
      plan.plan_code,
      plan.max_devices,
      plan.monthly_message_limit,
      plan.ai_enabled ? 1 : 0,
      now,
      userId
    );

  return (await getSubscriptionByUserId(userId))!;
}

export async function listUserDevices(userId: string): Promise<DeviceRecord[]> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT * FROM whatsapp_devices WHERE user_id = $1 ORDER BY created_at DESC`,
      [userId]
    );
    return res.rows.map(mapDevice);
  }
  const rows = sqliteDb!
    .prepare('SELECT * FROM whatsapp_devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as Record<string, unknown>[];
  return rows.map(mapDevice);
}

export async function findUserDevice(
  deviceId: string,
  userId: string
): Promise<DeviceRecord | null> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT * FROM whatsapp_devices WHERE id = $1 AND user_id = $2 LIMIT 1',
      [deviceId, userId]
    );
    return res.rowCount ? mapDevice(res.rows[0]) : null;
  }
  const row = sqliteDb!
    .prepare('SELECT * FROM whatsapp_devices WHERE id = ? AND user_id = ? LIMIT 1')
    .get(deviceId, userId) as Record<string, unknown> | undefined;
  return row ? mapDevice(row) : null;
}

export async function findChannelWithSecretsBySlug(
  gowaDeviceId: string
): Promise<{ device: DeviceRecord; secrets: ChannelCredentialsConfig } | null> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT * FROM whatsapp_devices WHERE LOWER(gowa_device_id) = LOWER($1) LIMIT 1',
      [gowaDeviceId]
    );
    if (res.rowCount === 0) return null;
    const row = res.rows[0];
    return {
      device: mapDevice(row),
      secrets: decryptChannelConfig(row.channel_config),
    };
  }
  const row = sqliteDb!
    .prepare('SELECT * FROM whatsapp_devices WHERE LOWER(gowa_device_id) = LOWER(?) LIMIT 1')
    .get(gowaDeviceId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    device: mapDevice(row),
    secrets: decryptChannelConfig(row.channel_config),
  };
}

export async function createDeviceRecord(
  userId: string,
  gowaDeviceId: string,
  channelType: ChannelType = 'WHATSAPP_GOWA',
  initialStatus: DeviceConnectionStatus = 'QR_READY',
  initialConfig: ChannelCredentialsConfig = {}
): Promise<DeviceRecord> {
  const now = new Date().toISOString();
  const encryptedChannelCfg = encryptField(JSON.stringify(initialConfig), fieldKey);

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `INSERT INTO whatsapp_devices (user_id, gowa_device_id, channel_type, channel_config, connection_status, bot_active, keyword_rules)
       VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb)
       RETURNING *`,
      [
        userId,
        gowaDeviceId,
        channelType,
        encryptedChannelCfg,
        initialStatus,
        true,
      ]
    );
    return mapDevice(res.rows[0]);
  }
  const id = crypto.randomUUID();
  sqliteDb!
    .prepare(
      `INSERT INTO whatsapp_devices (id, user_id, gowa_device_id, channel_type, channel_config, phone_number, connection_status, bot_active, welcome_message, system_prompt, keyword_rules, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, '', '', '[]', ?, ?)`
    )
    .run(
      id,
      userId,
      gowaDeviceId,
      channelType,
      encryptedChannelCfg,
      initialStatus,
      1,
      now,
      now
    );
  return (await findUserDevice(id, userId))!;
}

export async function updateDeviceConnection(
  deviceId: string,
  status: DeviceConnectionStatus,
  phoneNumber: string | null
): Promise<void> {
  const now = new Date().toISOString();
  if (pgPool) {
    await scopedQuery(pgPool,
      `UPDATE whatsapp_devices
       SET connection_status = $2,
           phone_number = COALESCE($3, phone_number),
           updated_at = NOW()
       WHERE id = $1`,
      [deviceId, status, phoneNumber]
    );
    return;
  }
  sqliteDb!
    .prepare(
      `UPDATE whatsapp_devices
       SET connection_status = ?,
           phone_number = COALESCE(?, phone_number),
           updated_at = ?
       WHERE id = ?`
    )
    .run(status, phoneNumber, now, deviceId);
}

export async function updateDeviceConfig(
  deviceId: string,
  userId: string,
  config: {
    bot_active: boolean;
    welcome_message: string;
    system_prompt: string;
    keyword_rules: KeywordRule[];
    channel_credentials?: Partial<ChannelCredentialsConfig>;
    connection_status?: DeviceConnectionStatus;
    phone_number?: string | null;
  }
): Promise<DeviceRecord | null> {
  const now = new Date().toISOString();
  const encryptedWelcome = encryptField(config.welcome_message, fieldKey);
  const encryptedPrompt = encryptField(config.system_prompt, fieldKey);

  // Merge incoming channel credentials with existing secrets so blank fields preserve saved secrets
  let nextEncryptedChannelCfg: string | null = null;
  if (config.channel_credentials) {
    let existingSecrets: ChannelCredentialsConfig = {};
    if (pgPool) {
      const cur = await scopedQuery(pgPool,
        'SELECT channel_config FROM whatsapp_devices WHERE id = $1 AND user_id = $2 LIMIT 1',
        [deviceId, userId]
      );
      if (cur.rowCount) {
        existingSecrets = decryptChannelConfig(cur.rows[0].channel_config);
      }
    } else {
      const cur = sqliteDb!
        .prepare('SELECT channel_config FROM whatsapp_devices WHERE id = ? AND user_id = ? LIMIT 1')
        .get(deviceId, userId) as { channel_config: string } | undefined;
      if (cur) {
        existingSecrets = decryptChannelConfig(cur.channel_config);
      }
    }

    const merged: ChannelCredentialsConfig = { ...existingSecrets };
    const patch = config.channel_credentials;
    if (typeof patch.telegram_bot_token === 'string' && patch.telegram_bot_token.trim()) {
      merged.telegram_bot_token = patch.telegram_bot_token.trim();
    }
    if (typeof patch.telegram_webhook_secret === 'string' && patch.telegram_webhook_secret.trim()) {
      merged.telegram_webhook_secret = patch.telegram_webhook_secret.trim();
    }
    if (typeof patch.instagram_page_id === 'string') {
      merged.instagram_page_id = patch.instagram_page_id.trim();
    }
    if (typeof patch.instagram_access_token === 'string' && patch.instagram_access_token.trim()) {
      merged.instagram_access_token = patch.instagram_access_token.trim();
    }
    if (typeof patch.instagram_verify_token === 'string' && patch.instagram_verify_token.trim()) {
      merged.instagram_verify_token = patch.instagram_verify_token.trim();
    }
    if (typeof patch.instagram_app_secret === 'string' && patch.instagram_app_secret.trim()) {
      merged.instagram_app_secret = patch.instagram_app_secret.trim();
    }
    if (typeof patch.allowed_origins === 'string') {
      merged.allowed_origins = patch.allowed_origins.trim() || '*';
    }
    if (typeof patch.widget_title === 'string') {
      merged.widget_title = patch.widget_title.trim().slice(0, 80) || 'Support Chat';
    }
    if (typeof patch.widget_greeting === 'string') {
      merged.widget_greeting = patch.widget_greeting.trim().slice(0, 240) || 'Hi! How can we help you today?';
    }
    if (isValidBusinessMode(patch.business_mode)) {
      merged.business_mode = patch.business_mode;
    }
    if (isValidBotResponseLanguage(patch.response_language)) {
      merged.response_language = patch.response_language;
    }
    if (typeof patch.web_mic==='boolean') merged.web_mic=patch.web_mic;
    if (patch.voice_mode !== undefined) merged.voice_mode = patch.voice_mode;
    if (typeof patch.interactive_buttons === 'boolean') {
      merged.interactive_buttons = patch.interactive_buttons;
    }
    if (typeof patch.assistant_enabled === 'boolean') {
      merged.assistant_enabled = patch.assistant_enabled;
    }
    if (typeof patch.assistant_name === 'string') {
      const trimmedName = patch.assistant_name.trim().slice(0, 40);
      merged.assistant_name = trimmedName || DEFAULT_ASSISTANT_PERSONA.assistantName;
    }
    if (isValidAssistantTone(patch.assistant_tone)) {
      merged.assistant_tone = patch.assistant_tone;
    }
    nextEncryptedChannelCfg = encryptField(JSON.stringify(merged), fieldKey);
  }

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `UPDATE whatsapp_devices
       SET bot_active = $2,
           welcome_message = $3,
           system_prompt = $4,
           keyword_rules = $5::jsonb,
           channel_config = COALESCE($6, channel_config),
           connection_status = COALESCE($7, connection_status),
           phone_number = COALESCE($8, phone_number),
           updated_at = NOW()
       WHERE id = $1 AND user_id = $9
       RETURNING *`,
      [
        deviceId,
        config.bot_active,
        encryptedWelcome,
        encryptedPrompt,
        JSON.stringify(config.keyword_rules),
        nextEncryptedChannelCfg,
        config.connection_status ?? null,
        config.phone_number ?? null,
        userId,
      ]
    );
    return res.rowCount ? mapDevice(res.rows[0]) : null;
  }

  sqliteDb!
    .prepare(
      `UPDATE whatsapp_devices
       SET bot_active = ?,
           welcome_message = ?,
           system_prompt = ?,
           keyword_rules = ?,
           channel_config = COALESCE(?, channel_config),
           connection_status = COALESCE(?, connection_status),
           phone_number = COALESCE(?, phone_number),
           updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      config.bot_active ? 1 : 0,
      encryptedWelcome,
      encryptedPrompt,
      JSON.stringify(config.keyword_rules),
      nextEncryptedChannelCfg,
      config.connection_status ?? null,
      config.phone_number ?? null,
      now,
      deviceId,
      userId
    );
  return findUserDevice(deviceId, userId);
}

export async function deleteDeviceRecord(deviceId: string, userId: string): Promise<boolean> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'DELETE FROM whatsapp_devices WHERE id = $1 AND user_id = $2',
      [deviceId, userId]
    );
    return (res.rowCount || 0) > 0;
  }
  const info = sqliteDb!
    .prepare('DELETE FROM whatsapp_devices WHERE id = ? AND user_id = ?')
    .run(deviceId, userId);
  return Number(info.changes) > 0;
}

// Current previews use an encrypted JSON envelope so arbitrary customer text,
// including strings beginning with enc:v1:, is never mistaken for ciphertext.
function readMessageLogPreview(row: Record<string, unknown>): string {
  const parse = (value: string) => {
    try { return JSON.parse(decryptField(value,fieldKey)); } catch { return null; }
  };
  const raw=String(row.message_preview || '');
  if (raw) {
    if (!raw.startsWith('enc:v1:')) return raw;
    const decoded=parse(raw);
    return typeof decoded?.reply==='string' ? decoded.reply : '';
  }
  // Older acknowledged inbound replies were recorded with empty previews.
  // Their ledger update and log insert shared the same transaction timestamp.
  // Recover only an unambiguous match for this exact tenant device and recipient.
  const candidates=row.legacy_delivery;
  if(Array.isArray(candidates) && candidates.length===1){
    const candidate=candidates[0];
    const payload=parse(String(candidate.payload||''));
    const reply=parse(String(candidate.reply||''));
    if(payload?.sender===row.recipient_phone && typeof reply?.reply==='string')return reply.reply;
  }
  return '';
}

export async function listMessageLogs(userId: string, limit = 100): Promise<MessageLogRecord[]> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT l.id, l.user_id, l.device_id, d.gowa_device_id, l.recipient_phone, l.direction, l.status, l.message_preview, l.created_at
       FROM message_logs l
       JOIN whatsapp_devices d ON d.id = l.device_id AND d.user_id=l.user_id
       WHERE l.user_id = $1
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT $2`,
      [userId, limit]
    );
    // Internal delivery ledger intentionally grants no tenant role access.
    // Only recover blanks from the already-authorized list and constrain the
    // privileged lookup by both the authenticated tenant and exact log IDs.
    const blankIds=res.rows.filter(r=>!r.message_preview && r.direction==='OUTBOUND' && r.status==='SENT').map(r=>r.id);
    if(blankIds.length && currentTenant()===userId) {
      const pool=pgPool;
      const recovery=await systemScope(()=>scopedQuery(pool,
        `SELECT l.id,
          (SELECT jsonb_agg(jsonb_build_object('reply',i.reply_enc,'payload',i.payload_enc))
           FROM inbound_delivery i WHERE i.device_id=d.gowa_device_id AND i.state='SENT'
             AND i.updated_at=l.created_at AND i.updated_at>=d.created_at AND i.provider_message_id IS NOT NULL) AS legacy_delivery
         FROM message_logs l JOIN whatsapp_devices d ON d.id=l.device_id AND d.user_id=l.user_id
         WHERE l.user_id=$1 AND l.id=ANY($2::uuid[]) AND COALESCE(l.message_preview,'')=''
           AND l.direction='OUTBOUND' AND l.status='SENT'`,[userId,blankIds]));
      const byId=new Map(recovery.rows.map(r=>[String(r.id),r.legacy_delivery]));
      for(const row of res.rows)row.legacy_delivery=byId.get(String(row.id));
    }
    return res.rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      device_id: String(r.device_id),
      gowa_device_id: String(r.gowa_device_id),
      recipient_phone: String(r.recipient_phone),
      direction: r.direction as MessageDirection,
      status: r.status as MessageStatus,
      message_preview: readMessageLogPreview(r),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT l.id, l.user_id, l.device_id, d.gowa_device_id, l.recipient_phone, l.direction, l.status, l.message_preview, l.created_at
       FROM message_logs l
       JOIN whatsapp_devices d ON d.id = l.device_id AND d.user_id=l.user_id
       WHERE l.user_id = ?
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT ?`
    )
    .all(userId, limit) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    device_id: String(r.device_id),
    gowa_device_id: String(r.gowa_device_id),
    recipient_phone: String(r.recipient_phone),
    direction: r.direction as MessageDirection,
    status: r.status as MessageStatus,
    message_preview: readMessageLogPreview(r),
    created_at: String(r.created_at),
  }));
}

function decodeQuotaCache(value: unknown): QuotaConsumeResult {
  if (value && typeof value === 'object' && 'encrypted' in value && typeof value.encrypted === 'string') {
    return JSON.parse(decryptField(value.encrypted,fieldKey)) as QuotaConsumeResult;
  }
  return value as QuotaConsumeResult; // legacy entries, scoped to their original device
}

export async function consumeMessageQuota(
  gowaDeviceId: string,
  senderPhone: string,
  messagePreview = '',
  idempotencyKey?: string,
  deferOutboundLog = false,
  allowDefaultReply = false,
  expectedVoiceRule?: Pick<KeywordRule, 'id' | 'trigger' | 'reply'>
): Promise<QuotaConsumeResult> {
  const cleanIdem = idempotencyKey?.trim() ? crypto.createHash('sha256').update(JSON.stringify([gowaDeviceId, idempotencyKey.trim()])).digest('hex') : '';
  const legacyIdem = idempotencyKey?.trim().slice(0,128) || '';
  const rawLookup = gowaDeviceId.trim();
  const lookupDigits = rawLookup.includes('@lid') ? '' : (rawLookup.split('@')[0] || '').split(':')[0].replace(/[^\d]/g, '');
  const lookupPhoneDigits = lookupDigits.length >= 7 ? lookupDigits : '';

  if (pgPool) {
    const client = await scopedConnect(pgPool);
    try {
      await client.query('BEGIN');

      if (cleanIdem) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [cleanIdem]);
        const cached = await client.query(
          'SELECT response_json FROM webhook_idempotency WHERE gowa_device_id = $1 AND idempotency_key IN ($2,$3) ORDER BY (idempotency_key=$2) DESC LIMIT 1',
          [gowaDeviceId,cleanIdem,legacyIdem]
        );
        if ((cached.rowCount || 0) > 0) {
          await client.query('COMMIT');
          return { ...decodeQuotaCache(cached.rows[0].response_json), deduplicated: true };
        }
      }

      const lookupRes = await client.query(
        `SELECT
           d.id AS device_id, d.user_id, d.bot_active, d.channel_config, d.welcome_message, d.system_prompt, d.keyword_rules,
           s.id AS subscription_id, s.plan_code, s.status AS subscription_status,
           s.monthly_message_limit, s.messages_used_this_cycle, s.cycle_reset_at, s.ai_enabled
         FROM whatsapp_devices d
         JOIN subscriptions s ON s.user_id = d.user_id
         WHERE LOWER(d.gowa_device_id) = LOWER($1)
            OR ($2 <> '' AND REGEXP_REPLACE(COALESCE(d.phone_number, ''), '[^0-9]', '', 'g') = $2)
         ORDER BY (LOWER(d.gowa_device_id) = LOWER($1)) DESC
         LIMIT 1${expectedVoiceRule ? " FOR UPDATE OF d" : ""}`,
        [rawLookup, lookupPhoneDigits]
      );

      if (lookupRes.rowCount === 0) {
        await client.query('ROLLBACK');
        return { allowed: false, reason: 'DEVICE_NOT_FOUND' };
      }

      const t = lookupRes.rows[0];
      if (!t.bot_active) {
        await client.query('ROLLBACK');
        return { allowed: false, reason: 'BOT_INACTIVE', user_id: String(t.user_id), device_id: String(t.device_id) };
      }

      const rules = parseRules(t.keyword_rules);
      const intelligentMatch = matchKeywordIntelligent(messagePreview, rules);
      const matchedRule = expectedVoiceRule
        ? rules.find(r => r.id === expectedVoiceRule.id && r.trigger === expectedVoiceRule.trigger && r.reply === expectedVoiceRule.reply) || null
        : intelligentMatch.rule;
      if (expectedVoiceRule && !matchedRule) {
        await client.query('ROLLBACK');
        return {allowed:false,reason:'VOICE_RULE_CHANGED'};
      }
      const decChannelCfg = decryptChannelConfig(t.channel_config);
      const businessMode: BusinessMode = isValidBusinessMode(decChannelCfg.business_mode)
        ? decChannelCfg.business_mode
        : 'general';
      const responseLanguage: BotResponseLanguage = isValidBotResponseLanguage(decChannelCfg.response_language)
        ? decChannelCfg.response_language
        : 'auto';
      const interactiveButtons = decChannelCfg.interactive_buttons !== false;
      const assistantEnabled = decChannelCfg.assistant_enabled !== false;
      const assistantName =
        (typeof decChannelCfg.assistant_name === 'string' && decChannelCfg.assistant_name.trim()
          ? decChannelCfg.assistant_name.trim()
          : DEFAULT_ASSISTANT_PERSONA.assistantName
        ).slice(0, 40);
      const assistantTone: AssistantTone = isValidAssistantTone(decChannelCfg.assistant_tone)
        ? decChannelCfg.assistant_tone
        : DEFAULT_ASSISTANT_PERSONA.tone;
      const decWelcome = decryptField(String(t.welcome_message || ''), fieldKey);
      const decPrompt = decryptField(String(t.system_prompt || ''), fieldKey);
      const subAiEnabled = Boolean(t.ai_enabled);
      const isPaymentQuery =
        !expectedVoiceRule && (intelligentMatch.inferredIntent === 'payment' || intelligentMatch.inferredIntent === 'review');

      let hasConfiguredPaymentModes = false;
      if (isPaymentQuery) {
        const payRow = await client.query('SELECT config_enc FROM payment_profiles WHERE user_id = $1 LIMIT 1', [
          t.user_id,
        ]);
        if (payRow.rowCount && payRow.rows[0]?.config_enc) {
          try {
            const parsed = JSON.parse(decryptField(String(payRow.rows[0].config_enc), fieldKey));
            hasConfiguredPaymentModes = getEnabledPaymentModes(sanitizePaymentProfile(parsed)).length > 0;
          } catch {
            hasConfiguredPaymentModes = false;
          }
        }
      }

      // Avoid burning Free tier quota when no keyword rule matches and AI/welcome/payment is disabled
      if (!allowDefaultReply && !matchedRule && !subAiEnabled && !decWelcome.trim() && !(isPaymentQuery && hasConfiguredPaymentModes)) {
        await client.query('ROLLBACK');
        return {
          allowed: false,
          reason: 'NO_MATCHING_RULE',
          user_id: String(t.user_id),
          device_id: String(t.device_id),
          business_mode: businessMode,
          response_language: responseLanguage,
          interactive_buttons: interactiveButtons,
          assistant_enabled: assistantEnabled,
          assistant_name: assistantName,
          assistant_tone: assistantTone,
          remaining_quota: Math.max(0, Number(t.monthly_message_limit) - Number(t.messages_used_this_cycle)),
        };
      }

      if (t.subscription_status !== 'ACTIVE') {
        await client.query(
          `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
           VALUES ($1, $2, $3, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', $4)`,
          [t.user_id, t.device_id, senderPhone, deferOutboundLog ? '' : messagePreview.slice(0, 240)]
        );
        await client.query('COMMIT');
        return { allowed: false, reason: 'SUBSCRIPTION_INACTIVE', user_id: String(t.user_id), device_id: String(t.device_id) };
      }

      if (new Date(String(t.cycle_reset_at)) <= new Date()) {
        await client.query(
          `UPDATE subscriptions
           SET messages_used_this_cycle = 0, cycle_reset_at = NOW() + INTERVAL '30 days', updated_at = NOW()
           WHERE id = $1 AND cycle_reset_at <= NOW()`,
          [t.subscription_id]
        );
      }

      const updateRes = await client.query(
        `UPDATE subscriptions
         SET messages_used_this_cycle = messages_used_this_cycle + 1, updated_at = NOW()
         WHERE user_id = $1 AND status = 'ACTIVE' AND messages_used_this_cycle < monthly_message_limit
         RETURNING plan_code, monthly_message_limit, messages_used_this_cycle, ai_enabled`,
        [t.user_id]
      );

      if (updateRes.rowCount === 0) {
        await client.query(
          `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
           VALUES ($1, $2, $3, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', $4)`,
          [t.user_id, t.device_id, senderPhone, deferOutboundLog ? '' : messagePreview.slice(0, 240)]
        );
        await client.query('COMMIT');
        return {
          allowed: false,
          reason: 'QUOTA_EXCEEDED',
          user_id: String(t.user_id),
          device_id: String(t.device_id),
          plan_code: t.plan_code as PlanCode,
          monthly_message_limit: Number(t.monthly_message_limit),
          messages_used_this_cycle: Number(t.messages_used_this_cycle),
          remaining_quota: 0,
        };
      }

      const u = updateRes.rows[0];
      if (!deferOutboundLog) await client.query(
        `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
         VALUES ($1, $2, $3, 'OUTBOUND', 'SENT', $4)`,
        [t.user_id, t.device_id, senderPhone, deferOutboundLog ? '' : messagePreview.slice(0, 240)]
      );

      const aiEnabled = Boolean(u.ai_enabled);
      const finalResult: QuotaConsumeResult = {
        allowed: true,
        user_id: String(t.user_id),
        device_id: String(t.device_id),
        plan_code: u.plan_code as PlanCode,
        ai_enabled: aiEnabled,
        welcome_message: decWelcome,
        system_prompt: aiEnabled ? decPrompt : '',
        keyword_rules: rules,
        matched_rule: matchedRule,
        matched_algorithm: intelligentMatch.algorithm,
        matched_confidence: intelligentMatch.confidence,
        business_mode: businessMode,
        response_language: responseLanguage,
        interactive_buttons: interactiveButtons,
        assistant_enabled: assistantEnabled,
        assistant_name: assistantName,
        assistant_tone: assistantTone,
        messages_used_this_cycle: Number(u.messages_used_this_cycle),
        monthly_message_limit: Number(u.monthly_message_limit),
        remaining_quota: Math.max(0, Number(u.monthly_message_limit) - Number(u.messages_used_this_cycle)),
      };

      if (cleanIdem) {
        await client.query(
          `INSERT INTO webhook_idempotency (idempotency_key, gowa_device_id, response_json)
           VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [cleanIdem, gowaDeviceId, JSON.stringify({ encrypted: encryptField(JSON.stringify(finalResult),fieldKey) })]
        );
      }

      await client.query('COMMIT');
      return finalResult;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db = sqliteDb!;
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    if (cleanIdem) {
      const cached = db
        .prepare('SELECT response_json FROM webhook_idempotency WHERE gowa_device_id = ? AND idempotency_key IN (?,?) ORDER BY (idempotency_key=?) DESC LIMIT 1')
        .get(gowaDeviceId,cleanIdem,legacyIdem,cleanIdem) as { response_json: string } | undefined;
      if (cached) {
        db.exec('COMMIT');
        return { ...(decodeQuotaCache(JSON.parse(cached.response_json))), deduplicated: true };
      }
    }

    let t = db
      .prepare(
        `SELECT
           d.id AS device_id, d.user_id, d.bot_active, d.channel_config, d.welcome_message, d.system_prompt, d.keyword_rules,
           s.id AS subscription_id, s.plan_code, s.status AS subscription_status,
           s.monthly_message_limit, s.messages_used_this_cycle, s.cycle_reset_at, s.ai_enabled
         FROM whatsapp_devices d
         JOIN subscriptions s ON s.user_id = d.user_id
         WHERE LOWER(d.gowa_device_id) = LOWER(?)
         LIMIT 1`
      )
      .get(rawLookup) as Record<string, unknown> | undefined;

    if (!t && lookupPhoneDigits) {
      const phoneCandidates = db
        .prepare(
          `SELECT
             d.id AS device_id, d.user_id, d.bot_active, d.channel_config, d.welcome_message, d.system_prompt, d.keyword_rules, d.phone_number,
             s.id AS subscription_id, s.plan_code, s.status AS subscription_status,
             s.monthly_message_limit, s.messages_used_this_cycle, s.cycle_reset_at, s.ai_enabled
           FROM whatsapp_devices d
           JOIN subscriptions s ON s.user_id = d.user_id
           WHERE d.phone_number IS NOT NULL AND d.phone_number <> ''`
        )
        .all() as Array<Record<string, unknown>>;
      t = phoneCandidates.find((row) => String(row.phone_number || '').replace(/[^\d]/g, '') === lookupPhoneDigits);
    }

    if (!t) {
      db.exec('ROLLBACK');
      return { allowed: false, reason: 'DEVICE_NOT_FOUND' };
    }

    if (!t.bot_active) {
      db.exec('ROLLBACK');
      return {
        allowed: false,
        reason: 'BOT_INACTIVE',
        user_id: String(t.user_id),
        device_id: String(t.device_id),
      };
    }

    const rules = parseRules(t.keyword_rules);
    const intelligentMatch = matchKeywordIntelligent(messagePreview, rules);
    const matchedRule = expectedVoiceRule
      ? rules.find(r => r.id === expectedVoiceRule.id && r.trigger === expectedVoiceRule.trigger && r.reply === expectedVoiceRule.reply) || null
      : intelligentMatch.rule;
    if (expectedVoiceRule && !matchedRule) {
      db.exec('ROLLBACK');
      return {allowed:false,reason:'VOICE_RULE_CHANGED'};
    }
    const decChannelCfg = decryptChannelConfig(t.channel_config);
    const businessMode: BusinessMode = isValidBusinessMode(decChannelCfg.business_mode)
      ? decChannelCfg.business_mode
      : 'general';
    const responseLanguage: BotResponseLanguage = isValidBotResponseLanguage(decChannelCfg.response_language)
      ? decChannelCfg.response_language
      : 'auto';
    const interactiveButtons = decChannelCfg.interactive_buttons !== false;
    const assistantEnabled = decChannelCfg.assistant_enabled !== false;
    const assistantName =
      (typeof decChannelCfg.assistant_name === 'string' && decChannelCfg.assistant_name.trim()
        ? decChannelCfg.assistant_name.trim()
        : DEFAULT_ASSISTANT_PERSONA.assistantName
      ).slice(0, 40);
    const assistantTone: AssistantTone = isValidAssistantTone(decChannelCfg.assistant_tone)
      ? decChannelCfg.assistant_tone
      : DEFAULT_ASSISTANT_PERSONA.tone;
    const decWelcome = decryptField(String(t.welcome_message || ''), fieldKey);
    const decPrompt = decryptField(String(t.system_prompt || ''), fieldKey);
    const subAiEnabled = Boolean(t.ai_enabled);
    const isPaymentQuery =
      !expectedVoiceRule && (intelligentMatch.inferredIntent === 'payment' || intelligentMatch.inferredIntent === 'review');

    let hasConfiguredPaymentModes = false;
    if (isPaymentQuery) {
      const payRow = db
        .prepare('SELECT config_enc FROM payment_profiles WHERE user_id = ? LIMIT 1')
        .get(String(t.user_id)) as { config_enc?: string } | undefined;
      if (payRow?.config_enc) {
        try {
          const parsed = JSON.parse(decryptField(String(payRow.config_enc), fieldKey));
          hasConfiguredPaymentModes = getEnabledPaymentModes(sanitizePaymentProfile(parsed)).length > 0;
        } catch {
          hasConfiguredPaymentModes = false;
        }
      }
    }

    if (!allowDefaultReply && !matchedRule && !subAiEnabled && !decWelcome.trim() && !(isPaymentQuery && hasConfiguredPaymentModes)) {
      db.exec('ROLLBACK');
      return {
        allowed: false,
        reason: 'NO_MATCHING_RULE',
        user_id: String(t.user_id),
        device_id: String(t.device_id),
        business_mode: businessMode,
        response_language: responseLanguage,
        interactive_buttons: interactiveButtons,
        assistant_enabled: assistantEnabled,
        assistant_name: assistantName,
        assistant_tone: assistantTone,
        remaining_quota: Math.max(0, Number(t.monthly_message_limit) - Number(t.messages_used_this_cycle)),
      };
    }

    if (t.subscription_status !== 'ACTIVE') {
      db.prepare(
        `INSERT INTO message_logs (id, user_id, device_id, recipient_phone, direction, status, message_preview, created_at)
         VALUES (?, ?, ?, ?, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', ?, ?)`
      ).run(crypto.randomUUID(), String(t.user_id), String(t.device_id), senderPhone, deferOutboundLog ? '' : messagePreview.slice(0, 240), now);
      db.exec('COMMIT');
      return {
        allowed: false,
        reason: 'SUBSCRIPTION_INACTIVE',
        user_id: String(t.user_id),
        device_id: String(t.device_id),
      };
    }

    if (new Date(String(t.cycle_reset_at)) <= new Date()) {
      const nextReset = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      db.prepare(
        `UPDATE subscriptions
         SET messages_used_this_cycle = 0, cycle_reset_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(nextReset, now, String(t.subscription_id));
    }

    const updateInfo = db
      .prepare(
        `UPDATE subscriptions
         SET messages_used_this_cycle = messages_used_this_cycle + 1,
             updated_at = ?
         WHERE user_id = ?
           AND status = 'ACTIVE'
           AND messages_used_this_cycle < monthly_message_limit`
      )
      .run(now, String(t.user_id));

    if (Number(updateInfo.changes) === 0) {
      db.prepare(
        `INSERT INTO message_logs (id, user_id, device_id, recipient_phone, direction, status, message_preview, created_at)
         VALUES (?, ?, ?, ?, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', ?, ?)`
      ).run(crypto.randomUUID(), String(t.user_id), String(t.device_id), senderPhone, deferOutboundLog ? '' : messagePreview.slice(0, 240), now);
      db.exec('COMMIT');
      return {
        allowed: false,
        reason: 'QUOTA_EXCEEDED',
        user_id: String(t.user_id),
        device_id: String(t.device_id),
        plan_code: t.plan_code as PlanCode,
        monthly_message_limit: Number(t.monthly_message_limit),
        messages_used_this_cycle: Number(t.messages_used_this_cycle),
        remaining_quota: 0,
      };
    }

    const updatedSub = db
      .prepare('SELECT plan_code, monthly_message_limit, messages_used_this_cycle, ai_enabled FROM subscriptions WHERE user_id = ? LIMIT 1')
      .get(String(t.user_id)) as Record<string, unknown>;

    db.prepare(
      `INSERT INTO message_logs (id, user_id, device_id, recipient_phone, direction, status, message_preview, created_at)
       VALUES (?, ?, ?, ?, 'OUTBOUND', 'SENT', ?, ?)`
    ).run(crypto.randomUUID(), String(t.user_id), String(t.device_id), senderPhone, deferOutboundLog ? '' : messagePreview.slice(0, 240), now);

    const aiEnabled = Boolean(updatedSub.ai_enabled);
    const limit = Number(updatedSub.monthly_message_limit);
    const used = Number(updatedSub.messages_used_this_cycle);

    const finalResult: QuotaConsumeResult = {
      allowed: true,
      user_id: String(t.user_id),
      device_id: String(t.device_id),
      plan_code: updatedSub.plan_code as PlanCode,
      ai_enabled: aiEnabled,
      welcome_message: decWelcome,
      system_prompt: aiEnabled ? decPrompt : '',
      keyword_rules: rules,
      matched_rule: matchedRule,
      matched_algorithm: intelligentMatch.algorithm,
      matched_confidence: intelligentMatch.confidence,
      business_mode: businessMode,
      response_language: responseLanguage,
      interactive_buttons: interactiveButtons,
      assistant_enabled: assistantEnabled,
      assistant_name: assistantName,
      assistant_tone: assistantTone,
      messages_used_this_cycle: used,
      monthly_message_limit: limit,
      remaining_quota: Math.max(0, limit - used),
    };

    if (cleanIdem) {
      db.prepare(
        `INSERT OR IGNORE INTO webhook_idempotency (idempotency_key, gowa_device_id, response_json, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(cleanIdem, gowaDeviceId, JSON.stringify({ encrypted: encryptField(JSON.stringify(finalResult),fieldKey) }), now);
    }

    db.exec('COMMIT');
    return finalResult;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ============================================================================
// Customer Payment Modes & Order Follow-Up Automation Helpers
// ============================================================================

export async function getPaymentProfile(userId: string): Promise<CustomerPaymentProfile> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT config_enc, updated_at FROM payment_profiles WHERE user_id = $1 LIMIT 1',
      [userId]
    );
    if (res.rowCount === 0) return createDefaultPaymentProfile();
    const dec = decryptField(String(res.rows[0].config_enc || ''), fieldKey);
    try {
      const parsed = JSON.parse(dec || '{}');
      return {
        ...sanitizePaymentProfile(parsed),
        updated_at: new Date(String(res.rows[0].updated_at)).toISOString(),
      };
    } catch {
      return createDefaultPaymentProfile();
    }
  }

  const row = sqliteDb!
    .prepare('SELECT config_enc, updated_at FROM payment_profiles WHERE user_id = ? LIMIT 1')
    .get(userId) as { config_enc?: string; updated_at?: string } | undefined;
  if (!row) return createDefaultPaymentProfile();
  const dec = decryptField(String(row.config_enc || ''), fieldKey);
  try {
    const parsed = JSON.parse(dec || '{}');
    return {
      ...sanitizePaymentProfile(parsed),
      updated_at: row.updated_at,
    };
  } catch {
    return createDefaultPaymentProfile();
  }
}

export async function upsertPaymentProfile(
  userId: string,
  payload: Partial<CustomerPaymentProfile>
): Promise<CustomerPaymentProfile> {
  const sanitized = sanitizePaymentProfile(payload);
  const encrypted = encryptField(JSON.stringify(sanitized), fieldKey);
  const now = new Date().toISOString();

  if (pgPool) {
    await scopedQuery(pgPool,
      `INSERT INTO payment_profiles (user_id, config_enc, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id) DO UPDATE SET config_enc = EXCLUDED.config_enc, updated_at = NOW()`,
      [userId, encrypted]
    );
    return { ...sanitized, updated_at: now };
  }

  sqliteDb!
    .prepare(
      `INSERT INTO payment_profiles (user_id, config_enc, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET config_enc = excluded.config_enc, updated_at = excluded.updated_at`
    )
    .run(userId, encrypted, now);

  return { ...sanitized, updated_at: now };
}

export async function listFollowupRules(userId: string): Promise<FollowupRuleConfig[]> {
  const defaults = createDefaultFollowupRules('');
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      'SELECT id, trigger_type, enabled, device_id, delay_hours, message_template, include_payment_modes, updated_at FROM followup_rules WHERE user_id = $1',
      [userId]
    );
    const byType = new Map<string, FollowupRuleConfig>();
    for (const r of res.rows) {
      if (!isValidFollowupTrigger(r.trigger_type)) continue;
      const trig: FollowupTriggerType = r.trigger_type;
      byType.set(trig, {
        id: String(r.id),
        trigger_type: trig,
        enabled: Boolean(r.enabled),
        device_id: r.device_id ? String(r.device_id) : '',
        delay_hours: Number(r.delay_hours || 0),
        message_template: decryptField(String(r.message_template || ''), fieldKey) || FOLLOWUP_TRIGGER_META[trig].defaultTemplate,
        include_payment_modes: Boolean(r.include_payment_modes),
        updated_at: new Date(String(r.updated_at)).toISOString(),
      });
    }
    return defaults.map((def) => byType.get(def.trigger_type) || def);
  }

  const rows = sqliteDb!
    .prepare(
      'SELECT id, trigger_type, enabled, device_id, delay_hours, message_template, include_payment_modes, updated_at FROM followup_rules WHERE user_id = ?'
    )
    .all(userId) as Array<Record<string, unknown>>;

  const byType = new Map<string, FollowupRuleConfig>();
  for (const r of rows) {
    if (!isValidFollowupTrigger(r.trigger_type)) continue;
    byType.set(r.trigger_type, {
      id: String(r.id),
      trigger_type: r.trigger_type,
      enabled: Boolean(r.enabled),
      device_id: r.device_id ? String(r.device_id) : '',
      delay_hours: Number(r.delay_hours || 0),
      message_template: decryptField(String(r.message_template || ''), fieldKey) || FOLLOWUP_TRIGGER_META[r.trigger_type].defaultTemplate,
      include_payment_modes: Boolean(r.include_payment_modes),
      updated_at: String(r.updated_at),
    });
  }
  return defaults.map((def) => byType.get(def.trigger_type) || def);
}

export async function upsertFollowupRule(
  userId: string,
  triggerType: FollowupTriggerType,
  payload: {
    enabled: boolean;
    device_id: string;
    delay_hours: number;
    message_template: string;
    include_payment_modes: boolean;
  }
): Promise<FollowupRuleConfig> {
  const cleanTemplate =
    payload.message_template.trim().slice(0, 1000) || FOLLOWUP_TRIGGER_META[triggerType].defaultTemplate;
  const encTemplate = encryptField(cleanTemplate, fieldKey);
  const delayHours = Math.max(0, Math.min(2400, Math.round(Number(payload.delay_hours) || 0)));
  const cleanDeviceId = payload.device_id.trim();
  const now = new Date().toISOString();

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `INSERT INTO followup_rules (user_id, trigger_type, enabled, device_id, delay_hours, message_template, include_payment_modes, updated_at)
       VALUES ($1, $2, $3, NULLIF($4, '')::uuid, $5, $6, $7, NOW())
       ON CONFLICT (user_id, trigger_type) DO UPDATE
       SET enabled = EXCLUDED.enabled,
           device_id = EXCLUDED.device_id,
           delay_hours = EXCLUDED.delay_hours,
           message_template = EXCLUDED.message_template,
           include_payment_modes = EXCLUDED.include_payment_modes,
           updated_at = NOW()
       RETURNING id`,
      [userId, triggerType, payload.enabled, cleanDeviceId, delayHours, encTemplate, payload.include_payment_modes]
    );
    return {
      id: String(res.rows[0].id),
      trigger_type: triggerType,
      enabled: payload.enabled,
      device_id: cleanDeviceId,
      delay_hours: delayHours,
      message_template: cleanTemplate,
      include_payment_modes: payload.include_payment_modes,
      updated_at: now,
    };
  }

  const ruleId = crypto.randomUUID();
  sqliteDb!
    .prepare(
      `INSERT INTO followup_rules (id, user_id, trigger_type, enabled, device_id, delay_hours, message_template, include_payment_modes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, trigger_type) DO UPDATE
       SET enabled = excluded.enabled,
           device_id = excluded.device_id,
           delay_hours = excluded.delay_hours,
           message_template = excluded.message_template,
           include_payment_modes = excluded.include_payment_modes,
           updated_at = excluded.updated_at`
    )
    .run(
      ruleId,
      userId,
      triggerType,
      payload.enabled ? 1 : 0,
      cleanDeviceId,
      delayHours,
      encTemplate,
      payload.include_payment_modes ? 1 : 0,
      now
    );

  return {
    id: ruleId,
    trigger_type: triggerType,
    enabled: payload.enabled,
    device_id: cleanDeviceId,
    delay_hours: delayHours,
    message_template: cleanTemplate,
    include_payment_modes: payload.include_payment_modes,
    updated_at: now,
  };
}

function mapFollowupTask(row: Record<string, unknown>): CustomerFollowupTask {
  let modes: PaymentModeKey[] = [];
  if (Array.isArray(row.selected_payment_modes)) {
    modes = row.selected_payment_modes as PaymentModeKey[];
  } else if (typeof row.selected_payment_modes === 'string') {
    try {
      const parsed = JSON.parse(row.selected_payment_modes);
      if (Array.isArray(parsed)) modes = parsed as PaymentModeKey[];
    } catch {
      modes = [];
    }
  }

  const triggerType = isValidFollowupTrigger(row.trigger_type) ? row.trigger_type : 'ORDER_DELIVERED';
  const status = isValidFollowupStatus(row.status) ? row.status : 'SCHEDULED';
  const rawQr = decryptField(String(row.custom_qr_data_url || ''), fieldKey);
  const rawLink = String(row.custom_payment_link || '');

  return {
    id: String(row.id),
    user_id: String(row.user_id),
    device_id: String(row.device_id),
    channel_label: row.gowa_device_id ? String(row.gowa_device_id) : undefined,
    trigger_type: triggerType,
    customer_name: String(row.customer_name || ''),
    customer_contact: String(row.customer_contact || ''),
    order_id: String(row.order_id || ''),
    product_name: String(row.product_name || ''),
    amount_display: String(row.amount_display || ''),
    currency_code: row.currency_code ? String(row.currency_code) : '',
    outbound_message_id: row.outbound_message_id ? String(row.outbound_message_id) : '',
    status,
    custom_payment_note: decryptField(String(row.custom_payment_note || ''), fieldKey),
    custom_qr_data_url: isValidQrImageDataUrl(rawQr) ? rawQr : '',
    custom_payment_link: isSafeHttpUrl(rawLink) ? rawLink : '',
    selected_payment_modes: modes,
    customer_feedback: decryptField(String(row.customer_feedback || ''), fieldKey),
    last_message_sent: decryptField(String(row.last_message_sent || ''), fieldKey),
    created_at: String(row.created_at),
    sent_at: row.sent_at ? String(row.sent_at) : null,
    completed_at: row.completed_at ? String(row.completed_at) : null,
  };
}

export async function listCustomerFollowups(userId: string, limit = 60): Promise<CustomerFollowupTask[]> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT f.*, d.gowa_device_id
       FROM customer_followups f
       LEFT JOIN whatsapp_devices d ON d.id = f.device_id
       WHERE f.user_id = $1
       ORDER BY f.created_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows.map(mapFollowupTask);
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT f.*, d.gowa_device_id
       FROM customer_followups f
       LEFT JOIN whatsapp_devices d ON d.id = f.device_id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as Array<Record<string, unknown>>;
  return rows.map(mapFollowupTask);
}

export async function findCustomerFollowupById(
  taskId: string,
  userId: string
): Promise<CustomerFollowupTask | null> {
  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `SELECT f.*, d.gowa_device_id
       FROM customer_followups f
       LEFT JOIN whatsapp_devices d ON d.id = f.device_id
       WHERE f.id = $1 AND f.user_id = $2
       LIMIT 1`,
      [taskId, userId]
    );
    return res.rowCount ? mapFollowupTask(res.rows[0]) : null;
  }

  const row = sqliteDb!
    .prepare(
      `SELECT f.*, d.gowa_device_id
       FROM customer_followups f
       LEFT JOIN whatsapp_devices d ON d.id = f.device_id
       WHERE f.id = ? AND f.user_id = ?
       LIMIT 1`
    )
    .get(taskId, userId) as Record<string, unknown> | undefined;
  return row ? mapFollowupTask(row) : null;
}

export async function createCustomerFollowup(
  userId: string,
  payload: {
    device_id: string;
    trigger_type: FollowupTriggerType;
    customer_name: string;
    customer_contact: string;
    order_id: string;
    product_name: string;
    amount_display: string;
    currency_code?: string;
    outbound_message_id?: string;
    custom_payment_note?: string;
    custom_qr_data_url?: string;
    custom_payment_link?: string;
    selected_payment_modes?: PaymentModeKey[];
    status?: FollowupStatus;
    last_message_sent?: string;
  }
): Promise<CustomerFollowupTask> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const encNote = payload.custom_payment_note ? encryptField(payload.custom_payment_note.trim().slice(0, 300), fieldKey) : '';
  const safeQr = payload.custom_qr_data_url && isValidQrImageDataUrl(payload.custom_qr_data_url) ? payload.custom_qr_data_url : '';
  const encQr = safeQr ? encryptField(safeQr, fieldKey) : '';
  const safeLink = payload.custom_payment_link && isSafeHttpUrl(payload.custom_payment_link) ? payload.custom_payment_link.trim() : '';
  const modes = Array.isArray(payload.selected_payment_modes) ? payload.selected_payment_modes : [];
  const status = payload.status || 'SCHEDULED';
  const encSentMsg = payload.last_message_sent ? encryptField(payload.last_message_sent.slice(0, 1500), fieldKey) : '';
  const sentAt = status === 'SENT' ? now : null;
  const currencyCode = String(payload.currency_code || '').trim().toUpperCase().slice(0, 8);
  const outboundMsgId = String(payload.outbound_message_id || '').trim().slice(0, 200);

  if (pgPool) {
    const res = await scopedQuery(pgPool,
      `INSERT INTO customer_followups (
         id, user_id, device_id, trigger_type, customer_name, customer_contact, order_id, product_name,
         amount_display, currency_code, outbound_message_id, status, custom_payment_note, custom_qr_data_url,
         custom_payment_link, selected_payment_modes, last_message_sent, sent_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, $17, $18)
       RETURNING *`,
      [
        id,
        userId,
        payload.device_id,
        payload.trigger_type,
        payload.customer_name.trim().slice(0, 100),
        payload.customer_contact.trim().slice(0, 64),
        payload.order_id.trim().slice(0, 48),
        payload.product_name.trim().slice(0, 140),
        payload.amount_display.trim().slice(0, 40),
        currencyCode,
        outboundMsgId,
        status,
        encNote,
        encQr,
        safeLink,
        JSON.stringify(modes),
        encSentMsg,
        sentAt,
      ]
    );
    return mapFollowupTask(res.rows[0]);
  }

  sqliteDb!
    .prepare(
      `INSERT INTO customer_followups (
         id, user_id, device_id, trigger_type, customer_name, customer_contact, order_id, product_name,
         amount_display, currency_code, outbound_message_id, status, custom_payment_note, custom_qr_data_url,
         custom_payment_link, selected_payment_modes, customer_feedback, last_message_sent, created_at, sent_at, completed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, NULL)`
    )
    .run(
      id,
      userId,
      payload.device_id,
      payload.trigger_type,
      payload.customer_name.trim().slice(0, 100),
      payload.customer_contact.trim().slice(0, 64),
      payload.order_id.trim().slice(0, 48),
      payload.product_name.trim().slice(0, 140),
      payload.amount_display.trim().slice(0, 40),
      currencyCode,
      outboundMsgId,
      status,
      encNote,
      encQr,
      safeLink,
      JSON.stringify(modes),
      encSentMsg,
      now,
      sentAt
    );

  return (await findCustomerFollowupById(id, userId))!;
}

export async function updateCustomerFollowupStatus(
  userId: string,
  taskId: string,
  params: {
    status: FollowupStatus;
    last_message_sent?: string;
    customer_feedback?: string;
    outbound_message_id?: string;
  }
): Promise<CustomerFollowupTask | null> {
  const now = new Date().toISOString();
  const encMsg = typeof params.last_message_sent === 'string'
    ? encryptField(params.last_message_sent.slice(0, 1500), fieldKey)
    : null;
  const encFeedback = typeof params.customer_feedback === 'string'
    ? encryptField(params.customer_feedback.slice(0, 400), fieldKey)
    : null;
  const outboundMsgId =
    typeof params.outbound_message_id === 'string' && params.outbound_message_id.trim()
      ? params.outbound_message_id.trim().slice(0, 200)
      : null;
  const isCompleted = params.status === 'PAID' || params.status === 'COMPLETED';
  const isSent = params.status === 'SENT';

  if (pgPool) {
    await scopedQuery(pgPool,
      `UPDATE customer_followups
       SET status = $3,
           last_message_sent = COALESCE($4, last_message_sent),
           customer_feedback = COALESCE($5, customer_feedback),
           outbound_message_id = COALESCE($8, outbound_message_id),
           sent_at = CASE WHEN $6 THEN COALESCE(sent_at, NOW()) ELSE sent_at END,
           completed_at = CASE WHEN $7 THEN NOW() ELSE completed_at END
       WHERE id = $1 AND user_id = $2`,
      [taskId, userId, params.status, encMsg, encFeedback, isSent, isCompleted, outboundMsgId]
    );
    return findCustomerFollowupById(taskId, userId);
  }

  sqliteDb!
    .prepare(
      `UPDATE customer_followups
       SET status = ?,
           last_message_sent = COALESCE(?, last_message_sent),
           customer_feedback = COALESCE(?, customer_feedback),
           outbound_message_id = COALESCE(?, outbound_message_id),
           sent_at = CASE WHEN ? = 1 THEN COALESCE(sent_at, ?) ELSE sent_at END,
           completed_at = CASE WHEN ? = 1 THEN ? ELSE completed_at END
       WHERE id = ? AND user_id = ?`
    )
    .run(
      params.status,
      encMsg,
      encFeedback,
      outboundMsgId,
      isSent ? 1 : 0,
      now,
      isCompleted ? 1 : 0,
      now,
      taskId,
      userId
    );
  return findCustomerFollowupById(taskId, userId);
}

export async function updateCustomerFollowupOutboundMessageId(
  userId: string,
  taskId: string,
  outboundMessageId: string
): Promise<void> {
  const cleanId = outboundMessageId.trim().slice(0, 200);
  if (!cleanId) return;
  if (pgPool) {
    await scopedQuery(
      pgPool,
      `UPDATE customer_followups SET outbound_message_id = $3 WHERE id = $1 AND user_id = $2`,
      [taskId, userId, cleanId]
    );
    return;
  }
  sqliteDb!
    .prepare(`UPDATE customer_followups SET outbound_message_id = ? WHERE id = ? AND user_id = ?`)
    .run(cleanId, taskId, userId);
}

function buildContactVariants(contact?: string | null, extraLid?: string | null): Set<string> {
  const out = new Set<string>();
  for (const raw of [contact, extraLid]) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    out.add(trimmed.toLowerCase());
    const userPart = trimmed.split('@')[0].split(':')[0];
    if (userPart) out.add(userPart.toLowerCase());
    if (!/@lid$/i.test(trimmed)) {
      const digits = userPart.replace(/\D/g, '');
      if (digits) {
        out.add(digits);
        out.add(`+${digits}`);
        if (digits.length > 10) {
          out.add(digits.slice(-10));
        }
      }
    }
  }
  return out;
}

export async function findMatchingCustomerFollowupByIdentifiers(
  userId: string,
  opts: {
    taskId?: string;
    quotedMessageId?: string;
    uuids?: string[];
    shortRefs?: string[];
    orderIds?: string[];
    sender?: string;
    senderLid?: string;
    preferPayment?: boolean;
    includeSettled?: boolean;
  }
): Promise<CustomerFollowupTask | null> {
  const tasks = await listCustomerFollowups(userId, 120);
  if (tasks.length === 0) return null;

  const candidateTasks = opts.includeSettled
    ? tasks
    : tasks.filter((t) => t.status !== 'CANCELLED');
  if (candidateTasks.length === 0) return null;

  // 1. Direct button payload task UUID
  if (opts.taskId) {
    const direct = candidateTasks.find((t) => t.id === opts.taskId);
    if (direct) return direct;
  }

  // 2. Explicit UUID mentioned inside message text (e.g. "Ref: <uuid>" or pasted UUID)
  const uuidSet = new Set((opts.uuids || []).map((u) => u.toLowerCase()));
  if (uuidSet.size > 0) {
    const byUuid = candidateTasks.find((t) => uuidSet.has(t.id.toLowerCase()));
    if (byUuid) return byUuid;
  }

  // 3. WhatsApp quoted/reply stanza message ID match against outbound_message_id
  const quotedId = String(opts.quotedMessageId || '').trim();
  if (quotedId) {
    const byQuoted = candidateTasks.find(
      (t) => t.outbound_message_id && t.outbound_message_id === quotedId
    );
    if (byQuoted) return byQuoted;
  }

  const senderVariants = buildContactVariants(opts.sender, opts.senderLid);

  const contactMatches = (t: CustomerFollowupTask): boolean => {
    if (senderVariants.size === 0) return false;
    const taskVariants = buildContactVariants(t.customer_contact);
    for (const v of senderVariants) {
      if (taskVariants.has(v)) return true;
    }
    return false;
  };

  // 4. Short 4-9 char reference prefix match (e.g. "Ref: E39D85")
  const shortRefs = (opts.shortRefs || [])
    .map((r) => r.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter((r) => r.length >= 4 && r.length <= 9);
  if (shortRefs.length > 0) {
    const matchesShortRef = (t: CustomerFollowupTask) => {
      const compactId = t.id.replace(/[^a-z0-9]/gi, '').toLowerCase();
      return shortRefs.some((r) => compactId.startsWith(r));
    };
    const byShortAndContact = candidateTasks.find((t) => matchesShortRef(t) && contactMatches(t));
    if (byShortAndContact) return byShortAndContact;

    const byShortOnly = candidateTasks.filter(matchesShortRef);
    if (byShortOnly.length === 1) return byShortOnly[0];
  }

  // 5. Explicit Order ID match (#ORD-123)
  const orderSet = new Set((opts.orderIds || []).map((o) => o.trim().toUpperCase()).filter(Boolean));
  if (orderSet.size > 0) {
    const byOrderAndContact = candidateTasks.find(
      (t) => orderSet.has(t.order_id.trim().toUpperCase()) && contactMatches(t)
    );
    if (byOrderAndContact) return byOrderAndContact;

    const byOrderOnly = candidateTasks.find((t) => orderSet.has(t.order_id.trim().toUpperCase()));
    if (byOrderOnly) return byOrderOnly;
  }

  // 6. Fallback to sender phone / normalized variants / LID
  const matchingByContact = candidateTasks.filter(contactMatches);
  if (matchingByContact.length === 0) return null;

  const isOpen = (t: CustomerFollowupTask) =>
    t.status === 'SENT' || t.status === 'REPLIED' || t.status === 'SCHEDULED' || t.status === 'PENDING_CONFIRMATION';

  matchingByContact.sort((a, b) => {
    const openDiff = Number(isOpen(b)) - Number(isOpen(a));
    if (openDiff !== 0) return openDiff;
    if (opts.preferPayment) {
      const payDiff =
        Number(b.trigger_type === 'PAYMENT_REQUEST') - Number(a.trigger_type === 'PAYMENT_REQUEST');
      if (payDiff !== 0) return payDiff;
    }
    return b.created_at.localeCompare(a.created_at);
  });

  return matchingByContact[0] || null;
}

export async function recordCustomerFeedbackByContact(
  userId: string,
  customerContact: string,
  feedbackText: string,
  extra?: { quotedMessageId?: string; senderLid?: string; uuids?: string[]; shortRefs?: string[]; orderIds?: string[] }
): Promise<void> {
  const cleanContact = customerContact.trim().slice(0, 64);
  if (!cleanContact || !feedbackText.trim()) return;
  const matched = await findMatchingCustomerFollowupByIdentifiers(userId, {
    sender: cleanContact,
    senderLid: extra?.senderLid,
    quotedMessageId: extra?.quotedMessageId,
    uuids: extra?.uuids,
    shortRefs: extra?.shortRefs,
    orderIds: extra?.orderIds,
  });
  if (!matched) return;
  const nextStatus: FollowupStatus =
    matched.status === 'SENT' || matched.status === 'SCHEDULED' ? 'REPLIED' : matched.status;
  await updateCustomerFollowupStatus(userId, matched.id, {
    status: nextStatus,
    customer_feedback: feedbackText.trim().slice(0, 350),
  });
}

export async function deleteCustomerFollowup(userId: string, taskId: string): Promise<boolean> {
  if (pgPool) {
    const res = await scopedQuery(pgPool, 'DELETE FROM customer_followups WHERE id = $1 AND user_id = $2', [
      taskId,
      userId,
    ]);
    return (res.rowCount || 0) > 0;
  }

  const info = sqliteDb!
    .prepare('DELETE FROM customer_followups WHERE id = ? AND user_id = ?')
    .run(taskId, userId);
  return Number(info.changes) > 0;
}

export async function listPendingOwnerConfirmations(
  userId: string,
  deviceId?: string
): Promise<CustomerFollowupTask[]> {
  const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  if (pgPool) {
    const res = deviceId
      ? await scopedQuery(
          pgPool,
          `SELECT f.*, d.gowa_device_id
           FROM customer_followups f
           LEFT JOIN whatsapp_devices d ON d.id = f.device_id
           WHERE f.user_id = $1 AND f.device_id = $2 AND f.status = 'PENDING_CONFIRMATION' AND f.created_at >= $3
           ORDER BY f.created_at ASC
           LIMIT 30`,
          [userId, deviceId, cutoffIso]
        )
      : await scopedQuery(
          pgPool,
          `SELECT f.*, d.gowa_device_id
           FROM customer_followups f
           LEFT JOIN whatsapp_devices d ON d.id = f.device_id
           WHERE f.user_id = $1 AND f.status = 'PENDING_CONFIRMATION' AND f.created_at >= $2
           ORDER BY f.created_at ASC
           LIMIT 30`,
          [userId, cutoffIso]
        );
    return res.rows.map(mapFollowupTask);
  }

  const rows = deviceId
    ? (sqliteDb!
        .prepare(
          `SELECT f.*, d.gowa_device_id
           FROM customer_followups f
           LEFT JOIN whatsapp_devices d ON d.id = f.device_id
           WHERE f.user_id = ? AND f.device_id = ? AND f.status = 'PENDING_CONFIRMATION' AND f.created_at >= ?
           ORDER BY f.created_at ASC
           LIMIT 30`
        )
        .all(userId, deviceId, cutoffIso) as Array<Record<string, unknown>>)
    : (sqliteDb!
        .prepare(
          `SELECT f.*, d.gowa_device_id
           FROM customer_followups f
           LEFT JOIN whatsapp_devices d ON d.id = f.device_id
           WHERE f.user_id = ? AND f.status = 'PENDING_CONFIRMATION' AND f.created_at >= ?
           ORDER BY f.created_at ASC
           LIMIT 30`
        )
        .all(userId, cutoffIso) as Array<Record<string, unknown>>);
  return rows.map(mapFollowupTask);
}

export async function updatePendingOwnerConfirmationAmount(
  userId: string,
  taskId: string,
  amountDisplay: string
): Promise<void> {
  const cleanAmount = amountDisplay.trim().slice(0, 40);
  if (!cleanAmount) return;
  if (pgPool) {
    await scopedQuery(
      pgPool,
      `UPDATE customer_followups SET amount_display = $3 WHERE id = $1 AND user_id = $2 AND status = 'PENDING_CONFIRMATION'`,
      [taskId, userId, cleanAmount]
    );
    return;
  }
  sqliteDb!
    .prepare(`UPDATE customer_followups SET amount_display = ? WHERE id = ? AND user_id = ? AND status = 'PENDING_CONFIRMATION'`)
    .run(cleanAmount, taskId, userId);
}

export async function cancelPendingOwnerConfirmations(
  userId: string,
  deviceId?: string
): Promise<number> {
  const now = new Date().toISOString();
  if (pgPool) {
    const res = deviceId
      ? await scopedQuery(
          pgPool,
          `UPDATE customer_followups SET status = 'CANCELLED', completed_at = $3 WHERE user_id = $1 AND device_id = $2 AND status = 'PENDING_CONFIRMATION'`,
          [userId, deviceId, now]
        )
      : await scopedQuery(
          pgPool,
          `UPDATE customer_followups SET status = 'CANCELLED', completed_at = $2 WHERE user_id = $1 AND status = 'PENDING_CONFIRMATION'`,
          [userId, now]
        );
    return res.rowCount || 0;
  }

  const info = deviceId
    ? sqliteDb!
        .prepare(
          `UPDATE customer_followups SET status = 'CANCELLED', completed_at = ? WHERE user_id = ? AND device_id = ? AND status = 'PENDING_CONFIRMATION'`
        )
        .run(now, userId, deviceId)
    : sqliteDb!
        .prepare(
          `UPDATE customer_followups SET status = 'CANCELLED', completed_at = ? WHERE user_id = ? AND status = 'PENDING_CONFIRMATION'`
        )
        .run(now, userId);
  return Number(info.changes);
}

export async function reserveOutboundFollowupQuota(params: {
  userId: string;
  deviceId: string;
}): Promise<{ ok: boolean; remaining_quota: number; reason?: 'QUOTA_EXCEEDED' | 'SUBSCRIPTION_INACTIVE' }> {
  const now = new Date().toISOString();

  if (pgPool) {
    const client = await scopedConnect(pgPool);
    try {
      await client.query('BEGIN');
      const subRes = await client.query(
        'SELECT status, monthly_message_limit, messages_used_this_cycle FROM subscriptions WHERE user_id = $1 FOR UPDATE',
        [params.userId]
      );
      if (subRes.rowCount === 0 || subRes.rows[0].status !== 'ACTIVE') {
        await client.query('ROLLBACK');
        return { ok: false, remaining_quota: 0, reason: 'SUBSCRIPTION_INACTIVE' };
      }
      await client.query("UPDATE subscriptions SET messages_used_this_cycle=0,cycle_reset_at=NOW()+INTERVAL '30 days' WHERE user_id=$1 AND cycle_reset_at<=NOW()",[params.userId]);
      const upd = await client.query(
        `UPDATE subscriptions
         SET messages_used_this_cycle = messages_used_this_cycle + 1, updated_at = NOW()
         WHERE user_id = $1 AND status = 'ACTIVE' AND messages_used_this_cycle < monthly_message_limit
         RETURNING monthly_message_limit, messages_used_this_cycle`,
        [params.userId]
      );
      if (upd.rowCount === 0) {
        await client.query('ROLLBACK');
        return { ok: false, remaining_quota: 0, reason: 'QUOTA_EXCEEDED' };
      }
      await client.query('COMMIT');
      const r = upd.rows[0];
      return {
        ok: true,
        remaining_quota: Math.max(0, Number(r.monthly_message_limit) - Number(r.messages_used_this_cycle)),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const db = sqliteDb!;
  db.exec('BEGIN IMMEDIATE');
  try {
    const sub = db
      .prepare('SELECT status, monthly_message_limit, messages_used_this_cycle FROM subscriptions WHERE user_id = ? LIMIT 1')
      .get(params.userId) as { status: string; monthly_message_limit: number; messages_used_this_cycle: number } | undefined;
    if (!sub || sub.status !== 'ACTIVE') {
      db.exec('ROLLBACK');
      return { ok: false, remaining_quota: 0, reason: 'SUBSCRIPTION_INACTIVE' };
    }
    db.prepare("UPDATE subscriptions SET messages_used_this_cycle=0,cycle_reset_at=? WHERE user_id=? AND cycle_reset_at<=?").run(new Date(Date.now()+30*86400000).toISOString(),params.userId,now);
    const upd = db
      .prepare(
        `UPDATE subscriptions
         SET messages_used_this_cycle = messages_used_this_cycle + 1, updated_at = ?
         WHERE user_id = ? AND status = 'ACTIVE' AND messages_used_this_cycle < monthly_message_limit`
      )
      .run(now, params.userId);
    if (Number(upd.changes) === 0) {
      db.exec('ROLLBACK');
      return { ok: false, remaining_quota: 0, reason: 'QUOTA_EXCEEDED' };
    }
    db.exec('COMMIT');
    return {
      ok: true,
      remaining_quota: Math.max(0, Number(sub.monthly_message_limit) - (Number(sub.messages_used_this_cycle) + 1)),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}



/** The quota reservation happens before send; only an acknowledged send is logged as SENT. */
export async function recordOutboundFollowupResult(params:{userId:string; deviceId:string; recipientContact:string; sent:boolean; message?:string}) {
  const status=params.sent?'SENT':'FAILED';
  const recipient=params.recipientContact.trim().slice(0,40);
  const preview=params.sent && params.message ? encryptField(JSON.stringify({reply:params.message}),fieldKey) : '';
  if(pgPool) {
    await scopedQuery(pgPool,"INSERT INTO message_logs (user_id,device_id,recipient_phone,direction,status,message_preview) VALUES($1,$2,$3,'OUTBOUND',$4,$5)",[params.userId,params.deviceId,recipient,status,preview]);
  } else {
    sqliteDb!.prepare("INSERT INTO message_logs (id,user_id,device_id,recipient_phone,direction,status,message_preview,created_at) VALUES(?,?,?,?,'OUTBOUND',?,?,?)").run(crypto.randomUUID(),params.userId,params.deviceId,recipient,status,preview,new Date().toISOString());
  }
}

/** Atomic pre-send claim. A claimed owner command is never automatically replayed. */
export async function claimOwnerCommandKey(device:string,id:string):Promise<boolean> {
  const key=crypto.createHash('sha256').update(JSON.stringify(['owner-command-v1',device,id])).digest('hex');
  if(!pgPool) {
    const info = sqliteDb!
      .prepare("INSERT OR IGNORE INTO webhook_idempotency (idempotency_key, gowa_device_id, response_json, created_at) VALUES (?, ?, ?, ?)")
      .run(key, device, JSON.stringify({owner_command_claimed:true}), new Date().toISOString());
    return Number(info.changes) === 1;
  }
  const result=await scopedQuery(pgPool,"INSERT INTO webhook_idempotency (idempotency_key,gowa_device_id,response_json) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING RETURNING idempotency_key",[key,device,JSON.stringify({owner_command_claimed:true})]);
  return result.rowCount===1;
}

export async function claimInboundDelivery(device: string, id: string, sender: string, message: string): Promise<string> {
  if (!pgPool) {
    if (!sqliteDb) throw new Error('Durable delivery requires PostgreSQL');
    const now = new Date().toISOString();
    const info = sqliteDb
      .prepare(
        "INSERT OR IGNORE INTO inbound_delivery(device_id,message_id,state,payload_enc,reply_enc,updated_at) VALUES(?,?,'PROCESSING',?,'',?)"
      )
      .run(device, id, encryptField(JSON.stringify({ sender, message }), fieldKey), now);
    if (Number(info.changes) === 1) return 'CLAIMED';
    const existing = sqliteDb
      .prepare('SELECT state FROM inbound_delivery WHERE device_id = ? AND message_id = ?')
      .get(device, id) as { state?: string } | undefined;
    return existing?.state || 'REVIEW';
  }
  const inserted = await scopedQuery(pgPool, "INSERT INTO inbound_delivery(device_id,message_id,state,payload_enc) VALUES($1,$2,'PROCESSING',$3) ON CONFLICT DO NOTHING RETURNING state", [device,id,encryptField(JSON.stringify({sender,message}),fieldKey)]);
  if (inserted.rowCount) return 'CLAIMED';
  const existing = await scopedQuery(pgPool, "SELECT state FROM inbound_delivery WHERE device_id=$1 AND message_id=$2", [device,id]);
  return existing.rows[0]?.state || 'REVIEW';
}
export async function transitionInboundDelivery(device: string,id: string,from: string,to: string,providerId?: string,sender?: string,reason?: string,menu?:MenuSession): Promise<void> {
  if (!pgPool) {
    if (!sqliteDb) throw new Error('Durable delivery requires PostgreSQL');
    const now = new Date().toISOString();
    if (to !== 'SENT') {
      const upd = sqliteDb
        .prepare(
          'UPDATE inbound_delivery SET state=?, provider_message_id=COALESCE(?,provider_message_id), reason_code=COALESCE(?,reason_code), updated_at=? WHERE device_id=? AND message_id=? AND state=?'
        )
        .run(to, providerId ?? null, reason ?? null, now, device, id, from);
      if (Number(upd.changes) !== 1) throw new Error('Delivery state conflict');
      return;
    }
    if (!providerId || !sender || from !== 'SENDING') throw new Error('Provider acknowledgement required');
    const db = sqliteDb;
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db
        .prepare('SELECT reply_enc FROM inbound_delivery WHERE device_id=? AND message_id=? AND state=?')
        .get(device, id, from) as { reply_enc?: string } | undefined;
      if (!row?.reply_enc) throw new Error('Delivery state conflict or missing prepared reply');
      const upd = db
        .prepare(
          'UPDATE inbound_delivery SET state=?, provider_message_id=?, reason_code=COALESCE(?,reason_code), updated_at=? WHERE device_id=? AND message_id=? AND state=?'
        )
        .run(to, providerId, reason ?? null, now, device, id, from);
      if (Number(upd.changes) !== 1) throw new Error('Delivery state conflict');
      const dev = db
        .prepare("SELECT id, user_id FROM whatsapp_devices WHERE gowa_device_id=? AND channel_type='WHATSAPP_GOWA' LIMIT 1")
        .get(device) as { id: string; user_id: string } | undefined;
      if (!dev) throw new Error('Delivery log device missing');
      db.prepare(
        "INSERT INTO message_logs (id,user_id,device_id,recipient_phone,direction,status,message_preview,created_at) VALUES(?,?,?,?,'OUTBOUND','SENT',?,?)"
      ).run(crypto.randomUUID(), dev.user_id, dev.id, sender, row.reply_enc, now);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return;
  }
  const sql = 'UPDATE inbound_delivery SET state=$4,provider_message_id=COALESCE($5,provider_message_id),reason_code=COALESCE($6,reason_code),updated_at=NOW() WHERE device_id=$1 AND message_id=$2 AND state=$3';
  const args = [device,id,from,to,providerId ?? null,reason ?? null];
  if (to !== 'SENT') {
    const result = await scopedQuery(pgPool, sql,args);
    if (result.rowCount !== 1) throw new Error('Delivery state conflict');
    return;
  }
  if (!providerId || !sender || from !== 'SENDING') throw new Error('Provider acknowledgement required');
  const client = await scopedConnect(pgPool);
  try {
    await client.query('BEGIN');
    const result = await client.query(sql+' RETURNING reply_enc',args);
    if (result.rowCount !== 1 || !result.rows[0].reply_enc) throw new Error('Delivery state conflict or missing prepared reply');
    const logged = await client.query(
      `INSERT INTO message_logs (user_id,device_id,recipient_phone,direction,status,message_preview)
       SELECT user_id,id,$2,'OUTBOUND','SENT',$3 FROM whatsapp_devices WHERE gowa_device_id=$1 AND channel_type='WHATSAPP_GOWA'`,
      [device,sender,result.rows[0].reply_enc]
    );
    if (logged.rowCount !== 1) throw new Error('Delivery log device missing');
    if(menu){
      await client.query("DELETE FROM voice_menus WHERE expires_at < now()-interval '10 minutes'");
      await client.query(`INSERT INTO voice_menus(device_id,sender_key,choices,token_hash,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '10 minutes')
        ON CONFLICT(device_id,sender_key) DO UPDATE SET choices=excluded.choices,used=false,
        token_hash=excluded.token_hash,expires_at=excluded.expires_at`,[menu.deviceId,menuHash(sender),
        JSON.stringify(menu.rules.map(ruleHash)),menu.token?sha256Hex(menu.token):null]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

export async function prepareInboundSend(device:string,id:string,reply:string):Promise<void> {
 if (!pgPool) {
   if (!sqliteDb) throw new Error('PostgreSQL required');
   const now = new Date().toISOString();
   const info = sqliteDb
     .prepare("UPDATE inbound_delivery SET state='SENDING', reply_enc=?, updated_at=? WHERE device_id=? AND message_id=? AND state='PROCESSING'")
     .run(encryptField(JSON.stringify({ reply }), fieldKey), now, device, id);
   if (Number(info.changes) !== 1) throw new Error('Delivery state conflict');
   return;
 }
 const result=await scopedQuery(pgPool, "UPDATE inbound_delivery SET state='SENDING',reply_enc=$3,updated_at=NOW() WHERE device_id=$1 AND message_id=$2 AND state='PROCESSING'",[device,id,encryptField(JSON.stringify({reply}),fieldKey)]);
 if(result.rowCount!==1) throw new Error('Delivery state conflict');
}
export async function listUnresolvedInboundDeliveries() {
 if (!pgPool) {
   if (!sqliteDb) throw new Error('PostgreSQL required');
   return sqliteDb
     .prepare("SELECT device_id,message_id,state,provider_message_id,reason_code,updated_at FROM inbound_delivery WHERE state='REVIEW' ORDER BY updated_at LIMIT 200")
     .all();
 }
 const result=await scopedQuery(pgPool, "SELECT device_id,message_id,state,provider_message_id,reason_code,updated_at FROM inbound_delivery WHERE state='REVIEW' OR (state IN ('PROCESSING','SENDING') AND updated_at < NOW()-INTERVAL '10 minutes') ORDER BY updated_at LIMIT 200");
 return result.rows;
}

export async function listDeviceInboundDeliveries(device: string) {
  if (!pgPool) {
    if (!sqliteDb) throw new Error('PostgreSQL required');
    return sqliteDb
      .prepare('SELECT message_id,state,provider_message_id,reason_code,updated_at FROM inbound_delivery WHERE device_id=? ORDER BY updated_at DESC LIMIT 50')
      .all(device);
  }
  const result=await scopedQuery(pgPool, 'SELECT message_id,state,provider_message_id,reason_code,updated_at FROM inbound_delivery WHERE device_id=$1 ORDER BY updated_at DESC LIMIT 50',[device]);
  return result.rows;
}

export type InboundJobPayload={device:string;id:string;sender:string;message:string;audioPath?:string;audioOnly?:boolean;selectionId?:string;selfKeyword?:boolean;quotedMessageId?:string;senderLid?:string;currency:string;traceparent?:string};
export async function enqueueInboundJob(payload:InboundJobPayload) {
  if(!pgPool)throw Error('PostgreSQL required for queue');
  // Serialize admission, not processing. A global and per-device cap prevents
  // unbounded pending backlog. Existing keys are returned even at capacity.
  const c=await pgPool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(48192165)');
    const d=await c.query("SELECT 1 FROM whatsapp_devices WHERE gowa_device_id=$1 AND channel_type='WHATSAPP_GOWA'",[payload.device]);
    if(!d.rowCount){await c.query('ROLLBACK');return {state:'UNKNOWN',duplicate:false};}
    const existing=await c.query('SELECT state FROM inbound_jobs WHERE device_id=$1 AND message_id=$2',[payload.device,payload.id]);
    if(existing.rowCount){await c.query('COMMIT');return {state:String(existing.rows[0].state),duplicate:true};}
    const ledger=await c.query('SELECT state FROM inbound_delivery WHERE device_id=$1 AND message_id=$2',[payload.device,payload.id]);
    if(ledger.rowCount){await c.query('COMMIT');return {state:String(ledger.rows[0].state),duplicate:true};}
    const capacity=await c.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE device_id=$1)::int AS device FROM inbound_jobs WHERE state IN ('QUEUED','RUNNING')",[payload.device]);
    if(capacity.rows[0].total>=10000||capacity.rows[0].device>=500){await c.query('ROLLBACK');return {state:'FULL',duplicate:false};}
    await c.query("INSERT INTO inbound_jobs(device_id,message_id,payload_enc) VALUES($1,$2,$3)",[payload.device,payload.id,encryptField(JSON.stringify(payload),fieldKey)]);
    await c.query('COMMIT');return {state:'QUEUED',duplicate:false};
  } catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function claimQueuedJob() {
  if(!pgPool)throw Error('PostgreSQL required for queue');
  const result=await pgPool.query(`WITH pending AS (
    SELECT device_id,message_id FROM inbound_jobs WHERE state='QUEUED' ORDER BY created_at,device_id,message_id
    FOR UPDATE SKIP LOCKED LIMIT 1)
    UPDATE inbound_jobs j SET state='RUNNING',claim_token=gen_random_uuid(),updated_at=now()
    FROM pending p WHERE (j.device_id,j.message_id)=(p.device_id,p.message_id)
    RETURNING j.device_id,j.message_id,j.claim_token,j.payload_enc`);
  const row=result.rows[0];if(!row)return null;
  let payload:InboundJobPayload|null=null;
  try {const decoded=JSON.parse(decryptField(row.payload_enc,fieldKey));
    if(decoded.device===row.device_id&&decoded.id===row.message_id)payload=decoded;}catch{}
  return {device:String(row.device_id),id:String(row.message_id),token:String(row.claim_token),payload};
}
export async function finishQueuedJob(job:{device:string;id:string;token:string},state:'SENT'|'SKIPPED'|'REVIEW',reason?:string) {
  if(!pgPool)throw Error('PostgreSQL required for queue');
  // Remove encrypted content on terminal transition; the existing delivery
  // ledger preserves its own reconciliation payload independently.
  const result=await pgPool.query("UPDATE inbound_jobs SET state=$4,reason_code=$5,payload_enc='',updated_at=now() WHERE device_id=$1 AND message_id=$2 AND claim_token=$3 AND state='RUNNING'",[job.device,job.id,job.token,state,reason||null]);
  if(result.rowCount!==1)throw Error('Queue claim no longer active');
}
export async function reviewStaleJobs() {
  if(!pgPool)return;
  // Never automatically retry an uncertain send. Resolve only confirmed ledger
  // states, otherwise require review. This also covers API crash after send.
  await pgPool.query(`UPDATE inbound_jobs j SET state=COALESCE(
    (SELECT CASE WHEN d.state IN ('SENT','SKIPPED') THEN d.state ELSE 'REVIEW' END FROM inbound_delivery d WHERE d.device_id=j.device_id AND d.message_id=j.message_id),'REVIEW'),
    payload_enc='',reason_code='STALE_CLAIM',updated_at=now() WHERE j.state='RUNNING' AND j.updated_at < now()-interval '10 minutes'`);
}
export async function queueSnapshot() {
  if(!pgPool)return [];
  return (await pgPool.query('SELECT state,count(*)::int AS count FROM inbound_jobs GROUP BY state ORDER BY state')).rows;
}
export async function deviceJobSnapshot(device:string) {
  if(!pgPool)return [];
  return (await scopedQuery(pgPool,'SELECT message_id,state,reason_code,updated_at FROM inbound_jobs WHERE device_id=$1 ORDER BY created_at DESC LIMIT 50',[device])).rows;
}

export async function databaseReady() { if(pgPool) await pgPool.query('SELECT 1'); else if(sqliteDb) sqliteDb.prepare('SELECT 1').get(); else throw Error('Database unavailable'); }

export async function listUnresolvedJobs() {
  if(!pgPool)return [];
  return (await pgPool.query("SELECT device_id,message_id,state,reason_code,updated_at FROM inbound_jobs WHERE state='REVIEW' OR (state='RUNNING' AND updated_at<now()-interval '10 minutes') ORDER BY updated_at LIMIT 200")).rows;
}

export type MenuSession={deviceId:string;rules:KeywordRule[];token?:string};
function menuHash(value:unknown) {
  return crypto.createHmac('sha256',fieldKey).update(JSON.stringify(['menu-v1',value])).digest('hex');
}
function ruleHash(r:KeywordRule){return menuHash([r.id,r.trigger,r.reply]);}

export async function menuAvailability(deviceId:string,sender:string) {
  if(!pgPool)throw Error('PostgreSQL required');
  const result=await pgPool.query(`SELECT s.status,
    (s.cycle_reset_at<=now() OR s.messages_used_this_cycle<s.monthly_message_limit) AND s.monthly_message_limit>0 AS available,
    EXISTS(SELECT 1 FROM voice_menus m WHERE m.device_id=d.id AND m.sender_key=$2
      AND m.expires_at>now()+interval '9 minutes 30 seconds') AS recent
    FROM whatsapp_devices d JOIN subscriptions s ON d.user_id=s.user_id WHERE d.id=$1 AND d.bot_active`,
    [deviceId,menuHash(sender)]);
  const row=result.rows[0];
  if(!row||row.status!=='ACTIVE')return 'SUBSCRIPTION_INACTIVE';
  if(!row.available)return 'QUOTA_EXCEEDED';
  return row.recent?'MENU_COOLDOWN':null;
}

export async function resolveMenuDigit(device:DeviceRecord,sender:string,digit:string) {
  if(!pgPool)throw Error('PostgreSQL required');
  const key=menuHash(sender);
  const r=await pgPool.query(`SELECT choices,used,expires_at>now() AS active FROM voice_menus
    WHERE device_id=$1 AND sender_key=$2 AND expires_at>now()-interval '10 minutes'`,[device.id,key]);
  const session=r.rows[0];
  if(!session)return undefined;
  if(!session.active || session.used)return null;
  const hash=session.choices[Number(digit)-1];
  const rule=device.keyword_rules.find(r=>ruleHash(r)===hash);
  if(!rule)return null;
  const claim=await pgPool.query(`UPDATE voice_menus SET used=true,token_hash=NULL WHERE device_id=$1 AND sender_key=$2
    AND expires_at>now() AND NOT used AND choices=$3::jsonb RETURNING device_id`,[device.id,key,JSON.stringify(session.choices)]);
  return claim.rowCount===1?rule:null;
}

export async function micDestination(token:string) {
  if(!pgPool||!process.env.VOICE_MIC_ORIGIN||!/^[a-f0-9]{48}$/.test(token))return null;
  const result=await pgPool.query(`SELECT d.phone_number,d.channel_config FROM voice_menus m
    JOIN whatsapp_devices d ON m.device_id=d.id JOIN subscriptions s ON s.user_id=d.user_id
    WHERE m.token_hash=$1 AND m.expires_at>now() AND NOT m.used AND d.bot_active
      AND d.channel_type='WHATSAPP_GOWA' AND d.connection_status='CONNECTED' AND s.status='ACTIVE'`,[sha256Hex(token)]);
  const row=result.rows[0];
  if(!row)return null;
  const cfg=decryptChannelConfig(row.channel_config);
  if(!cfg.web_mic || !['numbered','inherit','vosk'].includes(cfg.voice_mode||'inherit'))return null;
  const phone=String(row.phone_number||'').replace(/^\+/,'');
  return /^[1-9]\d{6,14}$/.test(phone)?phone:null;
}
