import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import {
  PLAN_DEFINITIONS,
  type DeviceConnectionStatus,
  type KeywordRule,
  type MessageDirection,
  type MessageStatus,
  type PlanCode,
  type SubscriptionStatus,
} from '../src/lib/quotaRules';

const { Pool } = pg;

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  password_hash: string;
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

export interface QuotaConsumeResult {
  allowed: boolean;
  reason?: 'DEVICE_NOT_FOUND' | 'BOT_INACTIVE' | 'SUBSCRIPTION_INACTIVE' | 'QUOTA_EXCEEDED';
  user_id?: string;
  device_id?: string;
  plan_code?: PlanCode;
  ai_enabled?: boolean;
  welcome_message?: string;
  system_prompt?: string;
  keyword_rules?: KeywordRule[];
  remaining_quota?: number;
  monthly_message_limit?: number;
  messages_used_this_cycle?: number;
}

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
let pgPool: pg.Pool | null = null;
let sqliteDb: DatabaseSync | null = null;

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

function mapDevice(row: Record<string, unknown>): DeviceRecord {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    gowa_device_id: String(row.gowa_device_id),
    phone_number: row.phone_number ? String(row.phone_number) : null,
    connection_status: row.connection_status as DeviceConnectionStatus,
    bot_active: Boolean(row.bot_active),
    welcome_message: String(row.welcome_message || ''),
    system_prompt: String(row.system_prompt || ''),
    keyword_rules: parseRules(row.keyword_rules),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function initDatabase(): Promise<'postgres' | 'sqlite'> {
  if (DATABASE_URL) {
    pgPool = new Pool({ connectionString: DATABASE_URL });
    const schemaPath = path.resolve(process.cwd(), 'backend/schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await pgPool.query(schemaSql);
    await seedDemoDataPg(pgPool);
    return 'postgres';
  }

  const dataDir = path.resolve(process.cwd(), '.data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'relaywa.db');
  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');

  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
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
  `);

  await seedDemoDataSqlite(sqliteDb);
  return 'sqlite';
}

async function seedDemoDataPg(pool: pg.Pool): Promise<void> {
  const existing = await pool.query('SELECT COUNT(*)::int AS total FROM users');
  if (existing.rows[0].total > 0) return;

  const demoEmail = 'demo@relaywa.app';
  const passwordHash = await bcrypt.hash('RelayDemo2026!', 10);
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
  if (row.total > 0) return;

  const now = new Date().toISOString();
  const resetAt = new Date(Date.now() + 18 * 24 * 60 * 60 * 1000).toISOString();
  const userId = crypto.randomUUID();
  const subId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const passwordHash = await bcrypt.hash('RelayDemo2026!', 10);

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?, ?, ?, ?, ?)`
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
      'SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1 LIMIT 1',
      [email]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      password_hash: String(r.password_hash),
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }
  const row = sqliteDb!
    .prepare('SELECT id, email, name, password_hash, created_at FROM users WHERE email = ? LIMIT 1')
    .get(email) as UserRecord | undefined;
  return row || null;
}

export async function findUserById(userId: string): Promise<Omit<UserRecord, 'password_hash'> | null> {
  if (pgPool) {
    const res = await pgPool.query(
      'SELECT id, email, name, created_at FROM users WHERE id = $1 LIMIT 1',
      [userId]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: String(r.id),
      email: String(r.email),
      name: String(r.name),
      created_at: new Date(String(r.created_at)).toISOString(),
    };
  }
  const row = sqliteDb!
    .prepare('SELECT id, email, name, created_at FROM users WHERE id = ? LIMIT 1')
    .get(userId) as Omit<UserRecord, 'password_hash'> | undefined;
  return row || null;
}

export async function createUserWithFreeSubscription(
  email: string,
  passwordHash: string,
  name: string
): Promise<{ user: Omit<UserRecord, 'password_hash'>; subscription: SubscriptionRecord }> {
  const free = PLAN_DEFINITIONS.FREE;
  const now = new Date().toISOString();
  const resetAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  if (pgPool) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const userRes = await client.query(
        `INSERT INTO users (email, password_hash, name)
         VALUES ($1, $2, $3)
         RETURNING id, email, name, created_at`,
        [email, passwordHash, name]
      );
      const u = userRes.rows[0];
      const subRes = await client.query(
        `INSERT INTO subscriptions (user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled)
         VALUES ($1, 'FREE', 'ACTIVE', $2, $3, 0, $4, false)
         RETURNING *`,
        [u.id, free.max_devices, free.monthly_message_limit, resetAt]
      );
      await client.query('COMMIT');
      return {
        user: {
          id: String(u.id),
          email: String(u.email),
          name: String(u.name),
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
      `INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?, ?, ?, ?, ?)`
    ).run(userId, email, passwordHash, name, now);

    db.prepare(
      `INSERT INTO subscriptions (id, user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, cycle_reset_at, ai_enabled, updated_at)
       VALUES (?, ?, 'FREE', 'ACTIVE', ?, ?, 0, ?, 0, ?)`
    ).run(subId, userId, free.max_devices, free.monthly_message_limit, resetAt, now);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const sub = await getSubscriptionByUserId(userId);
  return {
    user: { id: userId, email, name, created_at: now },
    subscription: sub!,
  };
}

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

export async function createDeviceRecord(
  userId: string,
  gowaDeviceId: string
): Promise<DeviceRecord> {
  const now = new Date().toISOString();
  if (pgPool) {
    const res = await pgPool.query(
      `INSERT INTO whatsapp_devices (user_id, gowa_device_id, connection_status, bot_active, keyword_rules)
       VALUES ($1, $2, 'QR_READY', false, '[]'::jsonb)
       RETURNING *`,
      [userId, gowaDeviceId]
    );
    return mapDevice(res.rows[0]);
  }
  const id = crypto.randomUUID();
  sqliteDb!
    .prepare(
      `INSERT INTO whatsapp_devices (id, user_id, gowa_device_id, phone_number, connection_status, bot_active, welcome_message, system_prompt, keyword_rules, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 'QR_READY', 0, '', '', '[]', ?, ?)`
    )
    .run(id, userId, gowaDeviceId, now, now);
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
  }
): Promise<DeviceRecord | null> {
  const now = new Date().toISOString();
  if (pgPool) {
    const res = await pgPool.query(
      `UPDATE whatsapp_devices
       SET bot_active = $2,
           welcome_message = $3,
           system_prompt = $4,
           keyword_rules = $5::jsonb,
           updated_at = NOW()
       WHERE id = $1 AND user_id = $6
       RETURNING *`,
      [
        deviceId,
        config.bot_active,
        config.welcome_message,
        config.system_prompt,
        JSON.stringify(config.keyword_rules),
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
           updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      config.bot_active ? 1 : 0,
      config.welcome_message,
      config.system_prompt,
      JSON.stringify(config.keyword_rules),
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
  messagePreview = ''
): Promise<QuotaConsumeResult> {
  if (pgPool) {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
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
      await client.query('COMMIT');

      const aiEnabled = Boolean(u.ai_enabled);
      return {
        allowed: true,
        user_id: String(t.user_id),
        device_id: String(t.device_id),
        plan_code: u.plan_code as PlanCode,
        ai_enabled: aiEnabled,
        welcome_message: aiEnabled ? String(t.welcome_message || '') : '',
        system_prompt: aiEnabled ? String(t.system_prompt || '') : '',
        keyword_rules: parseRules(t.keyword_rules),
        messages_used_this_cycle: Number(u.messages_used_this_cycle),
        monthly_message_limit: Number(u.monthly_message_limit),
        remaining_quota: Math.max(0, Number(u.monthly_message_limit) - Number(u.messages_used_this_cycle)),
      };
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

    db.exec('COMMIT');

    const aiEnabled = Boolean(updatedSub.ai_enabled);
    const limit = Number(updatedSub.monthly_message_limit);
    const used = Number(updatedSub.messages_used_this_cycle);

    return {
      allowed: true,
      user_id: String(t.user_id),
      device_id: String(t.device_id),
      plan_code: updatedSub.plan_code as PlanCode,
      ai_enabled: aiEnabled,
      welcome_message: aiEnabled ? String(t.welcome_message || '') : '',
      system_prompt: aiEnabled ? String(t.system_prompt || '') : '',
      keyword_rules: parseRules(t.keyword_rules),
      messages_used_this_cycle: used,
      monthly_message_limit: limit,
      remaining_quota: Math.max(0, limit - used),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
