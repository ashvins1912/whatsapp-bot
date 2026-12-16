import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import {
  PLAN_DEFINITIONS,
  matchKeywordRule,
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
  redactChannelConfig,
  type ChannelCredentialsConfig,
  type RedactedChannelSummary,
} from '../src/lib/channelHelpers';
import { shouldUseDbSsl } from '../src/lib/securityRules';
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
    | 'NO_MATCHING_RULE';
  deduplicated?: boolean;
  user_id?: string;
  device_id?: string;
  plan_code?: PlanCode;
  ai_enabled?: boolean;
  welcome_message?: string;
  system_prompt?: string;
  keyword_rules?: KeywordRule[];
  matched_rule?: KeywordRule | null;
  remaining_quota?: number;
  monthly_message_limit?: number;
  messages_used_this_cycle?: number;
}

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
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
    channel_summary: redactChannelConfig(decConfig),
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
  const useSsl = shouldUseDbSsl(DATABASE_URL, process.env.DATABASE_SSL);
  let ssl: pg.PoolConfig['ssl'] = false;

  if (useSsl) {
    const caPath = (process.env.DATABASE_CA_CERT_PATH || '').trim();
    const ca = caPath && fs.existsSync(caPath) ? fs.readFileSync(caPath, 'utf8') : undefined;
    ssl = {
      rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
      minVersion: 'TLSv1.2',
      ...(ca ? { ca } : {}),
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

export async function initDatabase(): Promise<{ engine: 'postgres' | 'sqlite'; sslActive: boolean }> {
  if (DATABASE_URL) {
    const config = buildPgPoolConfig();
    pgPool = new Pool(config);
    const schemaPath = path.resolve(process.cwd(), 'backend/schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await pgPool.query(schemaSql);
    await seedDemoDataPg(pgPool);
    return { engine: 'postgres', sslActive: Boolean(config.ssl) };
  }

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

  const devCols = sqliteDb.prepare('PRAGMA table_info(whatsapp_devices)').all() as Array<{ name: string }>;
  const devColNames = new Set(devCols.map((c) => c.name));
  if (!devColNames.has('channel_type')) {
    sqliteDb.exec("ALTER TABLE whatsapp_devices ADD COLUMN channel_type TEXT NOT NULL DEFAULT 'WHATSAPP_GOWA';");
  }
  if (!devColNames.has('channel_config')) {
    sqliteDb.exec("ALTER TABLE whatsapp_devices ADD COLUMN channel_config TEXT NOT NULL DEFAULT '';");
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
}

export async function findUserByEmail(email: string): Promise<UserRecord | null> {
  if (pgPool) {
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
      await pgPool.query(
        'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, password_hash = $2 WHERE id = $1',
        [userId, upgradedHash]
      );
    } else {
      await pgPool.query(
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
    const client = await pgPool.connect();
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

export async function hasAnyAdmin(): Promise<boolean> {
  if (pgPool) {
    const res = await pgPool.query("SELECT 1 FROM users WHERE role = 'ADMIN' LIMIT 1");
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
    const existing = await pgPool.query(
      "SELECT id FROM plan_requests WHERE user_id = $1 AND status = 'PENDING' LIMIT 1",
      [userId]
    );
    if ((existing.rowCount || 0) > 0) {
      throw new Error('PENDING_REQUEST_EXISTS');
    }
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const client = await pgPool.connect();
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const client = await pgPool.connect();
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
    await pgPool.query('UPDATE user_sessions SET revoked_at = NOW() WHERE token_jti_hash = $1', [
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
      ? await pgPool.query(
          `UPDATE user_sessions SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL AND token_jti_hash <> $2`,
          [userId, currentHash]
        )
      : await pgPool.query(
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
    const res = await pgPool.query(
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
    await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query('SELECT * FROM subscriptions WHERE user_id = $1 LIMIT 1', [userId]);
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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
    const res = await pgPool.query(
      'SELECT * FROM whatsapp_devices WHERE gowa_device_id = $1 LIMIT 1',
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
    .prepare('SELECT * FROM whatsapp_devices WHERE gowa_device_id = ? LIMIT 1')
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
    const res = await pgPool.query(
      `INSERT INTO whatsapp_devices (user_id, gowa_device_id, channel_type, channel_config, connection_status, bot_active, keyword_rules)
       VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb)
       RETURNING *`,
      [
        userId,
        gowaDeviceId,
        channelType,
        encryptedChannelCfg,
        initialStatus,
        channelType === 'WEB_WIDGET',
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
      channelType === 'WEB_WIDGET' ? 1 : 0,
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
    await pgPool.query(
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
      const cur = await pgPool.query(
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
    nextEncryptedChannelCfg = encryptField(JSON.stringify(merged), fieldKey);
  }

  if (pgPool) {
    const res = await pgPool.query(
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
    const res = await pgPool.query(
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

export async function listMessageLogs(userId: string, limit = 100): Promise<MessageLogRecord[]> {
  if (pgPool) {
    const res = await pgPool.query(
      `SELECT l.id, l.user_id, l.device_id, d.gowa_device_id, l.recipient_phone, l.direction, l.status, l.message_preview, l.created_at
       FROM message_logs l
       JOIN whatsapp_devices d ON d.id = l.device_id
       WHERE l.user_id = $1
       ORDER BY l.created_at DESC
       LIMIT $2`,
      [userId, limit]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      user_id: String(r.user_id),
      device_id: String(r.device_id),
      gowa_device_id: String(r.gowa_device_id),
      recipient_phone: String(r.recipient_phone),
      direction: r.direction as MessageDirection,
      status: r.status as MessageStatus,
      message_preview: String(r.message_preview || ''),
      created_at: new Date(String(r.created_at)).toISOString(),
    }));
  }

  const rows = sqliteDb!
    .prepare(
      `SELECT l.id, l.user_id, l.device_id, d.gowa_device_id, l.recipient_phone, l.direction, l.status, l.message_preview, l.created_at
       FROM message_logs l
       JOIN whatsapp_devices d ON d.id = l.device_id
       WHERE l.user_id = ?
       ORDER BY l.created_at DESC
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
    message_preview: String(r.message_preview || ''),
    created_at: String(r.created_at),
  }));
}

export async function consumeMessageQuota(
  gowaDeviceId: string,
  senderPhone: string,
  messagePreview = '',
  idempotencyKey?: string
): Promise<QuotaConsumeResult> {
  const cleanIdem = idempotencyKey ? idempotencyKey.trim().slice(0, 128) : '';

  if (pgPool) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');

      if (cleanIdem) {
        const cached = await client.query(
          'SELECT response_json FROM webhook_idempotency WHERE idempotency_key = $1 LIMIT 1',
          [cleanIdem]
        );
        if ((cached.rowCount || 0) > 0) {
          await client.query('COMMIT');
          return { ...(cached.rows[0].response_json as QuotaConsumeResult), deduplicated: true };
        }
      }

      const lookupRes = await client.query(
        `SELECT
           d.id AS device_id, d.user_id, d.bot_active, d.welcome_message, d.system_prompt, d.keyword_rules,
           s.id AS subscription_id, s.plan_code, s.status AS subscription_status,
           s.monthly_message_limit, s.messages_used_this_cycle, s.cycle_reset_at, s.ai_enabled
         FROM whatsapp_devices d
         JOIN subscriptions s ON s.user_id = d.user_id
         WHERE d.gowa_device_id = $1
         LIMIT 1`,
        [gowaDeviceId]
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
      const matchedRule = matchKeywordRule(messagePreview, rules);
      const decWelcome = decryptField(String(t.welcome_message || ''), fieldKey);
      const decPrompt = decryptField(String(t.system_prompt || ''), fieldKey);
      const subAiEnabled = Boolean(t.ai_enabled);

      // Avoid burning Free tier quota when no keyword rule matches and AI/welcome is disabled
      if (!matchedRule && !subAiEnabled && !decWelcome.trim()) {
        await client.query('ROLLBACK');
        return {
          allowed: false,
          reason: 'NO_MATCHING_RULE',
          user_id: String(t.user_id),
          device_id: String(t.device_id),
          remaining_quota: Math.max(0, Number(t.monthly_message_limit) - Number(t.messages_used_this_cycle)),
        };
      }

      if (t.subscription_status !== 'ACTIVE') {
        await client.query(
          `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
           VALUES ($1, $2, $3, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', $4)`,
          [t.user_id, t.device_id, senderPhone, messagePreview.slice(0, 240)]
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
          [t.user_id, t.device_id, senderPhone, messagePreview.slice(0, 240)]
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
      await client.query(
        `INSERT INTO message_logs (user_id, device_id, recipient_phone, direction, status, message_preview)
         VALUES ($1, $2, $3, 'OUTBOUND', 'SENT', $4)`,
        [t.user_id, t.device_id, senderPhone, messagePreview.slice(0, 240)]
      );

      const aiEnabled = Boolean(u.ai_enabled);
      const finalResult: QuotaConsumeResult = {
        allowed: true,
        user_id: String(t.user_id),
        device_id: String(t.device_id),
        plan_code: u.plan_code as PlanCode,
        ai_enabled: aiEnabled,
        welcome_message: aiEnabled ? decWelcome : '',
        system_prompt: aiEnabled ? decPrompt : '',
        keyword_rules: rules,
        matched_rule: matchedRule,
        messages_used_this_cycle: Number(u.messages_used_this_cycle),
        monthly_message_limit: Number(u.monthly_message_limit),
        remaining_quota: Math.max(0, Number(u.monthly_message_limit) - Number(u.messages_used_this_cycle)),
      };

      if (cleanIdem) {
        await client.query(
          `INSERT INTO webhook_idempotency (idempotency_key, gowa_device_id, response_json)
           VALUES ($1, $2, $3::jsonb)
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [cleanIdem, gowaDeviceId, JSON.stringify(finalResult)]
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
        .prepare('SELECT response_json FROM webhook_idempotency WHERE idempotency_key = ? LIMIT 1')
        .get(cleanIdem) as { response_json: string } | undefined;
      if (cached) {
        db.exec('COMMIT');
        return { ...(JSON.parse(cached.response_json) as QuotaConsumeResult), deduplicated: true };
      }
    }

    const t = db
      .prepare(
        `SELECT
           d.id AS device_id, d.user_id, d.bot_active, d.welcome_message, d.system_prompt, d.keyword_rules,
           s.id AS subscription_id, s.plan_code, s.status AS subscription_status,
           s.monthly_message_limit, s.messages_used_this_cycle, s.cycle_reset_at, s.ai_enabled
         FROM whatsapp_devices d
         JOIN subscriptions s ON s.user_id = d.user_id
         WHERE d.gowa_device_id = ?
         LIMIT 1`
      )
      .get(gowaDeviceId) as Record<string, unknown> | undefined;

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
    const matchedRule = matchKeywordRule(messagePreview, rules);
    const decWelcome = decryptField(String(t.welcome_message || ''), fieldKey);
    const decPrompt = decryptField(String(t.system_prompt || ''), fieldKey);
    const subAiEnabled = Boolean(t.ai_enabled);

    if (!matchedRule && !subAiEnabled && !decWelcome.trim()) {
      db.exec('ROLLBACK');
      return {
        allowed: false,
        reason: 'NO_MATCHING_RULE',
        user_id: String(t.user_id),
        device_id: String(t.device_id),
        remaining_quota: Math.max(0, Number(t.monthly_message_limit) - Number(t.messages_used_this_cycle)),
      };
    }

    if (t.subscription_status !== 'ACTIVE') {
      db.prepare(
        `INSERT INTO message_logs (id, user_id, device_id, recipient_phone, direction, status, message_preview, created_at)
         VALUES (?, ?, ?, ?, 'OUTBOUND', 'BLOCKED_QUOTA_EXCEEDED', ?, ?)`
      ).run(crypto.randomUUID(), String(t.user_id), String(t.device_id), senderPhone, messagePreview.slice(0, 240), now);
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
      ).run(crypto.randomUUID(), String(t.user_id), String(t.device_id), senderPhone, messagePreview.slice(0, 240), now);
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
    ).run(crypto.randomUUID(), String(t.user_id), String(t.device_id), senderPhone, messagePreview.slice(0, 240), now);

    const aiEnabled = Boolean(updatedSub.ai_enabled);
    const limit = Number(updatedSub.monthly_message_limit);
    const used = Number(updatedSub.messages_used_this_cycle);

    const finalResult: QuotaConsumeResult = {
      allowed: true,
      user_id: String(t.user_id),
      device_id: String(t.device_id),
      plan_code: updatedSub.plan_code as PlanCode,
      ai_enabled: aiEnabled,
      welcome_message: aiEnabled ? decWelcome : '',
      system_prompt: aiEnabled ? decPrompt : '',
      keyword_rules: rules,
      matched_rule: matchedRule,
      messages_used_this_cycle: used,
      monthly_message_limit: limit,
      remaining_quota: Math.max(0, limit - used),
    };

    if (cleanIdem) {
      db.prepare(
        `INSERT OR IGNORE INTO webhook_idempotency (idempotency_key, gowa_device_id, response_json, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(cleanIdem, gowaDeviceId, JSON.stringify(finalResult), now);
    }

    db.exec('COMMIT');
    return finalResult;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
