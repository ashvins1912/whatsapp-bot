import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PLAN_CATALOG, consumeMessageQuota } from './quotaService.js';

const { Pool } = pg;

const PORT = Number(process.env.PORT || 3000);
const DATABASE_URL = process.env.DATABASE_URL;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const INTERNAL_N8N_SECRET = process.env.INTERNAL_N8N_SECRET || crypto.randomBytes(24).toString('hex');
const GOWA_BASE_URL = (process.env.GOWA_BASE_URL || '').replace(/\/+$/, '');
const GOWA_BASIC_AUTH = process.env.GOWA_BASIC_AUTH || '';

const useSsl =
  process.env.DATABASE_SSL === 'true' ||
  (DATABASE_URL && !/localhost|127\.0\.0\.1/i.test(DATABASE_URL));

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: useSsl
    ? {
        rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false',
        minVersion: 'TLSv1.2',
      }
    : false,
  statement_timeout: 5000,
  idle_in_transaction_session_timeout: 5000,
  application_name: 'relaywa_api',
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  next();
});

function gowaHeaders(extra = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (GOWA_BASIC_AUTH) {
    headers['Authorization'] = `Basic ${Buffer.from(GOWA_BASIC_AUTH).toString('base64')}`;
  }
  return headers;
}

async function callGowa(path, options = {}) {
  if (!GOWA_BASE_URL) {
    throw new Error('GOWA_BASE_URL is not configured');
  }
  const res = await fetch(`${GOWA_BASE_URL}${path}`, {
    ...options,
    headers: gowaHeaders(options.headers || {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(json?.message || `GOWA error ${res.status}`);
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json;
}

async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const userRes = await pool.query('SELECT id, email, role FROM users WHERE id = $1 LIMIT 1', [decoded.sub]);
    if (userRes.rowCount === 0) {
      return res.status(401).json({ error: 'User not found' });
    }
    req.user = { id: userRes.rows[0].id, email: userRes.rows[0].email, role: userRes.rows[0].role };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function adminMiddleware(req, res, next) {
  if (!req.user || req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Administrator privileges required' });
  }
  return next();
}

function internalSecretMiddleware(req, res, next) {
  const provided = String(req.headers['x-internal-secret'] || '');
  const expectedBuf = Buffer.from(INTERNAL_N8N_SECRET);
  const providedBuf = Buffer.from(provided);
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return res.status(401).json({ error: 'Unauthorized internal request' });
  }
  return next();
}

// ============================================================================
// Auth & Subscription Routes
// ============================================================================

app.post('/api/auth/register', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const name = String(req.body?.name || '').trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Valid email is required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  if (!name) {
    return res.status(400).json({ error: 'Full name is required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rowCount > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const userRes = await client.query(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, passwordHash, name]
    );
    const user = userRes.rows[0];
    const free = PLAN_CATALOG.FREE;

    const subRes = await client.query(
      `INSERT INTO subscriptions (user_id, plan_code, status, max_devices, monthly_message_limit, messages_used_this_cycle, ai_enabled)
       VALUES ($1, 'FREE', 'ACTIVE', $2, $3, 0, $4)
       RETURNING *`,
      [user.id, free.max_devices, free.monthly_message_limit, free.ai_enabled]
    );

    await client.query('COMMIT');

    const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
    return res.status(201).json({
      token,
      user,
      subscription: subRes.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Failed to register account' });
  } finally {
    client.release();
  }
});

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  try {
    const userRes = await pool.query(
      `SELECT id, email, name, password_hash, created_at
       FROM users WHERE email = $1 LIMIT 1`,
      [email]
    );
    if (userRes.rowCount === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const row = userRes.rows[0];
    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const subRes = await pool.query(
      'SELECT * FROM subscriptions WHERE user_id = $1 LIMIT 1',
      [row.id]
    );

    const token = jwt.sign({ sub: row.id, email: row.email }, JWT_SECRET, { expiresIn: '7d' });
    return res.json({
      token,
      user: { id: row.id, email: row.email, name: row.name, created_at: row.created_at },
      subscription: subRes.rows[0],
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Failed to sign in' });
  }
});

app.get('/api/subscription/usage', authMiddleware, async (req, res) => {
  try {
    const subRes = await pool.query(
      'SELECT * FROM subscriptions WHERE user_id = $1 LIMIT 1',
      [req.user.id]
    );
    if (subRes.rowCount === 0) {
      return res.status(404).json({ error: 'Subscription not found' });
    }
    const sub = subRes.rows[0];
    const countRes = await pool.query(
      'SELECT COUNT(*)::int AS device_count FROM whatsapp_devices WHERE user_id = $1',
      [req.user.id]
    );
    const deviceCount = countRes.rows[0].device_count;
    const percentage = Math.min(
      100,
      Math.round((sub.messages_used_this_cycle / Math.max(1, sub.monthly_message_limit)) * 100)
    );

    return res.json({
      plan_code: sub.plan_code,
      status: sub.status,
      max_devices: sub.max_devices,
      connected_devices: deviceCount,
      monthly_message_limit: sub.monthly_message_limit,
      messages_used_this_cycle: sub.messages_used_this_cycle,
      remaining_quota: Math.max(0, sub.monthly_message_limit - sub.messages_used_this_cycle),
      usage_percentage: percentage,
      cycle_reset_at: sub.cycle_reset_at,
      ai_enabled: sub.ai_enabled,
    });
  } catch (err) {
    console.error('Usage error:', err);
    return res.status(500).json({ error: 'Failed to load subscription usage' });
  }
});

app.post('/api/subscription/upgrade', authMiddleware, async (req, res) => {
  const planCode = String(req.body?.plan_code || '').toUpperCase();
  const plan = PLAN_CATALOG[planCode];
  if (!plan) {
    return res.status(400).json({ error: 'Invalid plan_code. Must be FREE, PRO, or BUSINESS.' });
  }
  if (planCode !== 'FREE') {
    return res.status(403).json({
      error: 'Pro and Business plans require Administrator approval. Submit a free access request.',
      code: 'ADMIN_APPROVAL_REQUIRED',
    });
  }

  try {
    const countRes = await pool.query(
      'SELECT COUNT(*)::int AS device_count FROM whatsapp_devices WHERE user_id = $1',
      [req.user.id]
    );
    if (countRes.rows[0].device_count > plan.max_devices) {
      return res.status(409).json({
        error: `Remove excess WhatsApp devices before switching to ${plan.label} (max ${plan.max_devices}).`,
      });
    }

    const updated = await pool.query(
      `UPDATE subscriptions
       SET plan_code = 'FREE', status = 'ACTIVE', max_devices = $2,
           monthly_message_limit = $3, ai_enabled = $4, updated_at = NOW()
       WHERE user_id = $1
       RETURNING *`,
      [req.user.id, plan.max_devices, plan.monthly_message_limit, plan.ai_enabled]
    );

    return res.json({ subscription: updated.rows[0] });
  } catch (err) {
    console.error('Switch to FREE error:', err);
    return res.status(500).json({ error: 'Failed to update subscription plan' });
  }
});

app.post('/api/subscription/request-upgrade', authMiddleware, async (req, res) => {
  const requestedPlan = String(req.body?.requested_plan || '').toUpperCase();
  const userNote = String(req.body?.user_note || '').trim().slice(0, 500);
  if (requestedPlan !== 'PRO' && requestedPlan !== 'BUSINESS') {
    return res.status(400).json({ error: 'requested_plan must be PRO or BUSINESS' });
  }
  if (userNote.length < 3) {
    return res.status(400).json({ error: 'Please include a short note describing your use case.' });
  }

  try {
    const pending = await pool.query(
      "SELECT id FROM plan_requests WHERE user_id = $1 AND status = 'PENDING' LIMIT 1",
      [req.user.id]
    );
    if (pending.rowCount > 0) {
      return res.status(409).json({ error: 'A pending access request already exists' });
    }
    const inserted = await pool.query(
      `INSERT INTO plan_requests (user_id, requested_plan, status, user_note)
       VALUES ($1, $2, 'PENDING', $3)
       RETURNING *`,
      [req.user.id, requestedPlan, userNote]
    );
    return res.status(201).json({ request: inserted.rows[0] });
  } catch (err) {
    console.error('Request upgrade error:', err);
    return res.status(500).json({ error: 'Failed to submit plan access request' });
  }
});

app.get('/api/admin/requests', authMiddleware, adminMiddleware, async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT pr.*, u.email AS user_email, u.name AS user_name
       FROM plan_requests pr
       JOIN users u ON u.id = pr.user_id
       ORDER BY CASE WHEN pr.status = 'PENDING' THEN 0 ELSE 1 END, pr.created_at DESC
       LIMIT 100`
    );
    return res.json({ requests: result.rows });
  } catch (err) {
    console.error('Admin list requests error:', err);
    return res.status(500).json({ error: 'Failed to list plan requests' });
  }
});

app.post('/api/admin/requests/:requestId/approve', authMiddleware, adminMiddleware, async (req, res) => {
  const adminNote = String(req.body?.admin_note || 'Approved for free access').trim().slice(0, 500);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reqRes = await client.query(
      "SELECT * FROM plan_requests WHERE id = $1 AND status = 'PENDING' FOR UPDATE",
      [req.params.requestId]
    );
    if (reqRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pending request not found' });
    }
    const pr = reqRes.rows[0];
    const plan = PLAN_CATALOG[pr.requested_plan];
    const updReq = await client.query(
      `UPDATE plan_requests SET status = 'APPROVED', admin_note = $2, reviewed_by = $3, reviewed_at = NOW()
       WHERE id = $1 RETURNING *`,
      [pr.id, adminNote, req.user.id]
    );
    await client.query(
      `UPDATE subscriptions SET plan_code = $2, status = 'ACTIVE', max_devices = $3,
       monthly_message_limit = $4, ai_enabled = $5, updated_at = NOW() WHERE user_id = $1`,
      [pr.user_id, plan.plan_code, plan.max_devices, plan.monthly_message_limit, plan.ai_enabled]
    );
    await client.query('COMMIT');
    return res.json({ request: updReq.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Admin approve error:', err);
    return res.status(500).json({ error: 'Failed to approve request' });
  } finally {
    client.release();
  }
});

// ============================================================================
// GOWA Device Management Proxy Routes
// ============================================================================

app.get('/api/devices', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, user_id, gowa_device_id, phone_number, connection_status,
              bot_active, welcome_message, system_prompt, keyword_rules, created_at, updated_at
       FROM whatsapp_devices
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );
    return res.json({ devices: result.rows });
  } catch (err) {
    console.error('List devices error:', err);
    return res.status(500).json({ error: 'Failed to list devices' });
  }
});

app.post('/api/devices/create', authMiddleware, async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const subRes = await client.query(
      'SELECT * FROM subscriptions WHERE user_id = $1 FOR UPDATE',
      [req.user.id]
    );
    const sub = subRes.rows[0];
    if (!sub || sub.status !== 'ACTIVE') {
      await client.query('ROLLBACK');
      return res.status(402).json({ error: 'Active subscription required to add devices.' });
    }

    const countRes = await client.query(
      'SELECT COUNT(*)::int AS total FROM whatsapp_devices WHERE user_id = $1',
      [req.user.id]
    );
    if (countRes.rows[0].total >= sub.max_devices) {
      await client.query('ROLLBACK');
      return res.status(402).json({
        error: `Device limit reached (${countRes.rows[0].total}/${sub.max_devices}). Upgrade your plan to add more WhatsApp numbers.`,
        code: 'DEVICE_LIMIT_EXCEEDED',
      });
    }

    const customLabel = String(req.body?.label || 'wa')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .slice(0, 24);
    const gowaDeviceId = `${customLabel || 'wa'}-${crypto.randomBytes(4).toString('hex')}`;

    await callGowa('/devices', {
      method: 'POST',
      body: JSON.stringify({ device_id: gowaDeviceId }),
    });

    const insertRes = await client.query(
      `INSERT INTO whatsapp_devices (user_id, gowa_device_id, connection_status, bot_active, keyword_rules)
       VALUES ($1, $2, 'QR_READY', false, '[]'::jsonb)
       RETURNING *`,
      [req.user.id, gowaDeviceId]
    );

    await client.query('COMMIT');
    return res.status(201).json({ device: insertRes.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Create device error:', err);
    return res.status(err.status || 502).json({ error: err.message || 'Failed to register GOWA device' });
  } finally {
    client.release();
  }
});

app.get('/api/devices/:deviceId/qr', authMiddleware, async (req, res) => {
  try {
    const devRes = await pool.query(
      'SELECT * FROM whatsapp_devices WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.deviceId, req.user.id]
    );
    if (devRes.rowCount === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    const device = devRes.rows[0];

    const gowaResp = await callGowa('/app/login', {
      method: 'GET',
      headers: { 'X-Device-Id': device.gowa_device_id },
    });

    const results = gowaResp?.results || gowaResp || {};
    const isConnected = Boolean(results.is_connected || results.connected || results.jid);
    const phone = results.jid ? String(results.jid).split('@')[0].split(':')[0] : device.phone_number;
    const nextStatus = isConnected ? 'CONNECTED' : 'QR_READY';

    await pool.query(
      `UPDATE whatsapp_devices
       SET connection_status = $2,
           phone_number = COALESCE($3, phone_number),
           updated_at = NOW()
       WHERE id = $1`,
      [device.id, nextStatus, phone]
    );

    return res.json({
      device_id: device.id,
      gowa_device_id: device.gowa_device_id,
      status: nextStatus,
      phone_number: phone,
      qr_link: results.qr_link || results.qr_code || null,
      qr_duration: results.qr_duration || 30,
    });
  } catch (err) {
    console.error('QR proxy error:', err);
    return res.status(err.status || 502).json({ error: err.message || 'Failed to fetch QR from GOWA' });
  }
});

app.patch('/api/devices/:deviceId/config', authMiddleware, async (req, res) => {
  try {
    const devRes = await pool.query(
      'SELECT * FROM whatsapp_devices WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.deviceId, req.user.id]
    );
    if (devRes.rowCount === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }

    const subRes = await pool.query(
      'SELECT * FROM subscriptions WHERE user_id = $1 LIMIT 1',
      [req.user.id]
    );
    const sub = subRes.rows[0];

    const botActive = typeof req.body?.bot_active === 'boolean' ? req.body.bot_active : devRes.rows[0].bot_active;
    const systemPrompt = typeof req.body?.system_prompt === 'string' ? req.body.system_prompt : devRes.rows[0].system_prompt;
    const welcomeMessage = typeof req.body?.welcome_message === 'string' ? req.body.welcome_message : devRes.rows[0].welcome_message;
    const keywordRules = Array.isArray(req.body?.keyword_rules) ? req.body.keyword_rules : devRes.rows[0].keyword_rules;

    if (!sub?.ai_enabled && systemPrompt.trim().length > 0) {
      return res.status(402).json({
        error: 'AI Agent system prompts require a Pro or Business subscription.',
        code: 'AI_FEATURE_LOCKED',
      });
    }

    const updated = await pool.query(
      `UPDATE whatsapp_devices
       SET bot_active = $2,
           system_prompt = $3,
           welcome_message = $4,
           keyword_rules = $5::jsonb,
           updated_at = NOW()
       WHERE id = $1 AND user_id = $6
       RETURNING *`,
      [req.params.deviceId, botActive, systemPrompt, welcomeMessage, JSON.stringify(keywordRules), req.user.id]
    );

    return res.json({ device: updated.rows[0] });
  } catch (err) {
    console.error('Device config error:', err);
    return res.status(500).json({ error: 'Failed to update device configuration' });
  }
});

app.delete('/api/devices/:deviceId', authMiddleware, async (req, res) => {
  try {
    const devRes = await pool.query(
      'SELECT * FROM whatsapp_devices WHERE id = $1 AND user_id = $2 LIMIT 1',
      [req.params.deviceId, req.user.id]
    );
    if (devRes.rowCount === 0) {
      return res.status(404).json({ error: 'Device not found' });
    }
    const device = devRes.rows[0];

    if (GOWA_BASE_URL) {
      await callGowa('/app/logout', {
        method: 'GET',
        headers: { 'X-Device-Id': device.gowa_device_id },
      }).catch(() => {});
      await callGowa(`/devices/${encodeURIComponent(device.gowa_device_id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }

    await pool.query('DELETE FROM whatsapp_devices WHERE id = $1 AND user_id = $2', [
      device.id,
      req.user.id,
    ]);

    return res.json({ deleted: true, id: device.id });
  } catch (err) {
    console.error('Delete device error:', err);
    return res.status(500).json({ error: 'Failed to delete device' });
  }
});

app.get('/api/logs', authMiddleware, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT l.id, l.device_id, d.gowa_device_id, l.recipient_phone, l.direction, l.status, l.message_preview, l.created_at
       FROM message_logs l
       JOIN whatsapp_devices d ON d.id = l.device_id
       WHERE l.user_id = $1
       ORDER BY l.created_at DESC
       LIMIT 100`,
      [req.user.id]
    );
    return res.json({ logs: result.rows });
  } catch (err) {
    console.error('Logs error:', err);
    return res.status(500).json({ error: 'Failed to fetch message logs' });
  }
});

// ============================================================================
// Internal n8n Enforcement Endpoint (Protected by x-internal-secret)
// ============================================================================

app.post('/api/internal/n8n/authorize-and-reply', internalSecretMiddleware, async (req, res) => {
  const gowaDeviceId = String(req.body?.gowa_device_id || '').trim();
  const senderPhone = String(req.body?.sender_phone || '').trim();
  const messageText = String(req.body?.message_text || '').trim();

  if (!gowaDeviceId || !senderPhone) {
    return res.status(400).json({ error: 'gowa_device_id and sender_phone are required' });
  }

  try {
    const result = await consumeMessageQuota(pool, gowaDeviceId, senderPhone, messageText);

    if (!result.allowed) {
      const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 200;
      return res.status(statusCode).json({
        allowed: false,
        reason: result.reason,
        remaining_quota: result.remaining_quota ?? 0,
      });
    }

    return res.json({
      allowed: true,
      plan_code: result.plan_code,
      ai_enabled: result.ai_enabled,
      welcome_message: result.welcome_message,
      system_prompt: result.system_prompt,
      keyword_rules: result.keyword_rules,
      remaining_quota: result.remaining_quota,
      monthly_message_limit: result.monthly_message_limit,
      messages_used_this_cycle: result.messages_used_this_cycle,
    });
  } catch (err) {
    console.error('n8n authorize error:', err);
    return res.status(500).json({ error: 'Internal quota authorization failure' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`RelayWA Backend API listening on port ${PORT}`);
});
