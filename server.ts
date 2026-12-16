import 'dotenv/config';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  consumeMessageQuota,
  countUserDevices,
  createDeviceRecord,
  createUserWithFreeSubscription,
  deleteDeviceRecord,
  findUserByEmail,
  findUserById,
  findUserDevice,
  getSubscriptionByUserId,
  initDatabase,
  listMessageLogs,
  listUserDevices,
  updateDeviceConfig,
  updateDeviceConnection,
  updateSubscriptionPlan,
} from './server/db';
import {
  PLAN_DEFINITIONS,
  canAddDevice,
  isValidPlanCode,
  matchKeywordRule,
  sanitizeGowaDeviceId,
  validateDeviceConfigForPlan,
  type KeywordRule,
} from './src/lib/quotaRules';

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const INTERNAL_N8N_SECRET = process.env.INTERNAL_N8N_SECRET || crypto.randomBytes(24).toString('hex');
const GOWA_BASE_URL = (process.env.GOWA_BASE_URL || '').trim().replace(/\/+$/, '');
const GOWA_BASIC_AUTH = (process.env.GOWA_BASIC_AUTH || '').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();

interface AuthedRequest extends Request {
  user?: {
    id: string;
    email: string;
  };
  authMethod?: 'bearer' | 'cookie';
}

// Local GOWA sandbox state when GOWA_BASE_URL is not configured
const sandboxPairedDevices = new Map<string, { phone: string }>();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `relaywa_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${7 * 24 * 60 * 60}`,
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    'relaywa_session=',
    'HttpOnly',
    'Path=/',
    'Max-Age=0',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function gowaHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (GOWA_BASIC_AUTH) {
    headers['Authorization'] = `Basic ${Buffer.from(GOWA_BASIC_AUTH).toString('base64')}`;
  }
  return headers;
}

async function callGowa(
  endpointPath: string,
  options: { method?: string; body?: string; headers?: Record<string, string> } = {}
): Promise<Record<string, unknown>> {
  const res = await fetch(`${GOWA_BASE_URL}${endpointPath}`, {
    method: options.method || 'GET',
    body: options.body,
    headers: gowaHeaders(options.headers || {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(String(json?.message || `GOWA HTTP ${res.status}`)) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return json;
}

function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = String(req.headers.authorization || '');
  let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  let authMethod: 'bearer' | 'cookie' = 'bearer';

  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.relaywa_session) {
      token = cookies.relaywa_session;
      authMethod = 'cookie';
    }
  }

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (authMethod === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const requestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let originMatchesHost = false;
    if (origin && host) {
      try {
        originMatchesHost = new URL(origin).host === host;
      } catch {
        originMatchesHost = false;
      }
    }
    if (requestedWith !== 'XMLHttpRequest' && !originMatchesHost) {
      res.status(403).json({ error: 'CSRF validation failed' });
      return;
    }
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { sub: string; email: string };
    req.user = { id: decoded.sub, email: decoded.email };
    req.authMethod = authMethod;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

function internalSecretMiddleware(req: Request, res: Response, next: NextFunction): void {
  const provided = String(req.headers['x-internal-secret'] || '');
  const expectedBuf = Buffer.from(INTERNAL_N8N_SECRET);
  const providedBuf = Buffer.from(provided);
  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    res.status(401).json({ error: 'Unauthorized internal request' });
    return;
  }
  next();
}

async function generateAiReply(systemPrompt: string, incomingText: string): Promise<string> {
  if (GEMINI_API_KEY && GEMINI_API_KEY !== 'MY_GEMINI_API_KEY') {
    try {
      const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: `System instruction: ${systemPrompt || 'You are a concise, helpful WhatsApp support assistant.'}\n\nCustomer message: ${incomingText}`,
      });
      if (response.text) {
        return response.text.trim();
      }
    } catch (err) {
      console.warn('Gemini AI reply fallback:', err);
    }
  }
  return `AI Agent (${systemPrompt ? 'Custom Persona' : 'Default'}): Thanks for reaching out regarding "${incomingText.slice(0, 60)}". An automated response was generated within your Pro/Business AI quota.`;
}

async function startServer() {
  const dbEngine = await initDatabase();
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  // Health & Gateway Mode Info (no secrets exposed)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      db: dbEngine,
      gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox',
    });
  });

  // ============================================================================
  // Auth & Subscription Routes
  // ============================================================================

  app.post('/api/auth/register', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (!name || name.length < 2) {
      return res.status(400).json({ error: 'Please enter your full name.' });
    }

    try {
      const existing = await findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      const passwordHash = await bcrypt.hash(password, 10);
      const { user, subscription } = await createUserWithFreeSubscription(email, passwordHash, name);
      const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
      setSessionCookie(req, res, token);
      return res.status(201).json({ token, user, subscription });
    } catch (err) {
      console.error('Register error:', err);
      return res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    try {
      const user = await findUserByEmail(email);
      if (!user) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }
      const subscription = await getSubscriptionByUserId(user.id);
      const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: '7d' });
      setSessionCookie(req, res, token);
      return res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          created_at: user.created_at,
        },
        subscription,
      });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ error: 'Failed to sign in.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/session', async (req: AuthedRequest, res) => {
    try {
      const authHeader = String(req.headers.authorization || '');
      let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        const cookies = parseCookies(req.headers.cookie);
        token = cookies.relaywa_session || '';
      }
      if (!token) {
        return res.json({ authenticated: false, user: null, subscription: null });
      }
      const decoded = jwt.verify(token, JWT_SECRET) as { sub: string; email: string };
      const user = await findUserById(decoded.sub);
      if (!user) {
        return res.json({ authenticated: false, user: null, subscription: null });
      }
      const subscription = await getSubscriptionByUserId(user.id);
      return res.json({ authenticated: true, user, subscription });
    } catch {
      return res.json({ authenticated: false, user: null, subscription: null });
    }
  });

  app.get('/api/auth/me', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const user = await findUserById(req.user!.id);
      if (!user) {
        return res.status(401).json({ error: 'Session user not found' });
      }
      const subscription = await getSubscriptionByUserId(user.id);
      return res.json({ user, subscription });
    } catch (err) {
      console.error('Auth me error:', err);
      return res.status(500).json({ error: 'Failed to load profile' });
    }
  });

  app.get('/api/subscription/usage', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub) {
        return res.status(404).json({ error: 'Subscription not found' });
      }
      const connectedDevices = await countUserDevices(req.user!.id);
      const percentage = Math.min(
        100,
        Math.round((sub.messages_used_this_cycle / Math.max(1, sub.monthly_message_limit)) * 100)
      );

      return res.json({
        plan_code: sub.plan_code,
        status: sub.status,
        max_devices: sub.max_devices,
        connected_devices: connectedDevices,
        monthly_message_limit: sub.monthly_message_limit,
        messages_used_this_cycle: sub.messages_used_this_cycle,
        remaining_quota: Math.max(0, sub.monthly_message_limit - sub.messages_used_this_cycle),
        usage_percentage: percentage,
        cycle_reset_at: sub.cycle_reset_at,
        ai_enabled: sub.ai_enabled,
      });
    } catch (err) {
      console.error('Subscription usage error:', err);
      return res.status(500).json({ error: 'Failed to fetch subscription usage' });
    }
  });

  app.post('/api/subscription/upgrade', authMiddleware, async (req: AuthedRequest, res) => {
    const planCodeRaw = String(req.body?.plan_code || '').toUpperCase();
    if (!isValidPlanCode(planCodeRaw)) {
      return res.status(400).json({ error: 'Invalid plan_code. Choose FREE, PRO, or BUSINESS.' });
    }

    try {
      const plan = PLAN_DEFINITIONS[planCodeRaw];
      const deviceCount = await countUserDevices(req.user!.id);
      if (deviceCount > plan.max_devices) {
        return res.status(409).json({
          error: `You currently have ${deviceCount} devices. Remove ${deviceCount - plan.max_devices} device(s) before switching to ${plan.name}.`,
        });
      }

      const subscription = await updateSubscriptionPlan(req.user!.id, planCodeRaw);
      return res.json({
        subscription,
        checkout: {
          provider: 'simulated_checkout',
          status: 'completed',
          plan_code: plan.plan_code,
          amount_usd: plan.price_monthly,
        },
      });
    } catch (err) {
      console.error('Upgrade error:', err);
      return res.status(500).json({ error: 'Failed to update subscription plan' });
    }
  });

  // ============================================================================
  // GOWA Device Management Proxy Routes
  // ============================================================================

  app.get('/api/devices', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const devices = await listUserDevices(req.user!.id);
      return res.json({ devices, gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox' });
    } catch (err) {
      console.error('List devices error:', err);
      return res.status(500).json({ error: 'Failed to load WhatsApp devices' });
    }
  });

  app.post('/api/devices/create', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub || sub.status !== 'ACTIVE') {
        return res.status(402).json({ error: 'Active subscription required to register devices.' });
      }

      const currentCount = await countUserDevices(req.user!.id);
      if (!canAddDevice(currentCount, sub.max_devices)) {
        return res.status(402).json({
          error: `Device limit reached (${currentCount}/${sub.max_devices}). Upgrade your plan to add another WhatsApp number.`,
          code: 'DEVICE_LIMIT_EXCEEDED',
        });
      }

      const slug = sanitizeGowaDeviceId(String(req.body?.label || 'wa')) || 'wa';
      const gowaDeviceId = `${slug}-${crypto.randomBytes(3).toString('hex')}`;

      if (GOWA_BASE_URL) {
        await callGowa('/devices', {
          method: 'POST',
          body: JSON.stringify({ device_id: gowaDeviceId }),
        });
      }

      const device = await createDeviceRecord(req.user!.id, gowaDeviceId);
      return res.status(201).json({ device });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Create device error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to register device' });
    }
  });

  app.get('/api/devices/:deviceId/qr', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const device = await findUserDevice(String(req.params.deviceId), req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        const gowaResp = await callGowa('/app/login', {
          method: 'GET',
          headers: { 'X-Device-Id': device.gowa_device_id },
        });
        const results = (gowaResp.results || gowaResp || {}) as Record<string, unknown>;
        const isConnected = Boolean(results.is_connected || results.connected || results.jid);
        const phone = results.jid
          ? String(results.jid).split('@')[0].split(':')[0]
          : device.phone_number;
        const nextStatus = isConnected ? 'CONNECTED' : 'QR_READY';

        await updateDeviceConnection(device.id, nextStatus, phone);

        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: nextStatus,
          phone_number: phone,
          qr_link: results.qr_link || results.qr_code || null,
          qr_duration: Number(results.qr_duration || 30),
          gowa_mode: 'live',
        });
      }

      // Sandbox GOWA mode: check if device was paired or return live generated QR PNG data URL
      const sandboxPaired = sandboxPairedDevices.get(device.gowa_device_id);
      if (sandboxPaired || device.connection_status === 'CONNECTED') {
        const phone = sandboxPaired?.phone || device.phone_number || '+14155550192';
        await updateDeviceConnection(device.id, 'CONNECTED', phone);
        return res.json({
          device_id: device.id,
          gowa_device_id: device.gowa_device_id,
          status: 'CONNECTED',
          phone_number: phone,
          qr_link: null,
          qr_duration: 0,
          gowa_mode: 'sandbox',
        });
      }

      const qrPayload = `2@relaywa-gowa,${device.gowa_device_id},${crypto.randomBytes(8).toString('hex')}`;
      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 240,
        margin: 2,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      });

      return res.json({
        device_id: device.id,
        gowa_device_id: device.gowa_device_id,
        status: 'QR_READY',
        phone_number: null,
        qr_link: qrDataUrl,
        qr_duration: 30,
        gowa_mode: 'sandbox',
      });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('QR proxy error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to fetch QR code' });
    }
  });

  app.post('/api/devices/:deviceId/simulate-pair', authMiddleware, async (req: AuthedRequest, res) => {
    if (GOWA_BASE_URL) {
      return res.status(400).json({ error: 'Simulate pair is disabled when live GOWA_BASE_URL is configured.' });
    }
    try {
      const device = await findUserDevice(String(req.params.deviceId), req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      const suffix = String(Math.floor(1000 + Math.random() * 8999));
      const phone = `+1415555${suffix}`;
      sandboxPairedDevices.set(device.gowa_device_id, { phone });
      await updateDeviceConnection(device.id, 'CONNECTED', phone);
      const updated = await findUserDevice(device.id, req.user!.id);
      return res.json({ device: updated });
    } catch (err) {
      console.error('Simulate pair error:', err);
      return res.status(500).json({ error: 'Failed to pair device' });
    }
  });

  app.patch('/api/devices/:deviceId/config', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const device = await findUserDevice(String(req.params.deviceId), req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }
      const sub = await getSubscriptionByUserId(req.user!.id);
      if (!sub) {
        return res.status(404).json({ error: 'Subscription not found' });
      }

      const botActive =
        typeof req.body?.bot_active === 'boolean' ? req.body.bot_active : device.bot_active;
      const systemPrompt =
        typeof req.body?.system_prompt === 'string'
          ? req.body.system_prompt
          : device.system_prompt;
      const welcomeMessage =
        typeof req.body?.welcome_message === 'string'
          ? req.body.welcome_message
          : device.welcome_message;
      const rawRules = Array.isArray(req.body?.keyword_rules)
        ? req.body.keyword_rules
        : device.keyword_rules;

      const sanitizedRules: KeywordRule[] = rawRules
        .filter((r: unknown): r is Record<string, unknown> => typeof r === 'object' && r !== null)
        .map((r: Record<string, unknown>) => ({
          id: String(r.id || crypto.randomUUID()),
          trigger: String(r.trigger || '').trim().slice(0, 80),
          reply: String(r.reply || '').trim().slice(0, 1000),
          matchType: r.matchType === 'exact' ? 'exact' : 'contains',
        }))
        .filter((r: KeywordRule) => r.trigger.length > 0 && r.reply.length > 0);

      const validation = validateDeviceConfigForPlan(sub.plan_code, {
        system_prompt: systemPrompt,
        welcome_message: welcomeMessage,
      });

      if (!validation.valid) {
        return res.status(402).json({
          error: validation.reason,
          code: 'PLAN_FEATURE_LOCKED',
        });
      }

      const updated = await updateDeviceConfig(device.id, req.user!.id, {
        bot_active: botActive,
        welcome_message: welcomeMessage,
        system_prompt: systemPrompt,
        keyword_rules: sanitizedRules,
      });

      return res.json({ device: updated });
    } catch (err) {
      console.error('Device config update error:', err);
      return res.status(500).json({ error: 'Failed to save bot configuration' });
    }
  });

  app.delete('/api/devices/:deviceId', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const device = await findUserDevice(String(req.params.deviceId), req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      if (GOWA_BASE_URL) {
        await callGowa('/app/logout', {
          method: 'GET',
          headers: { 'X-Device-Id': device.gowa_device_id },
        }).catch(() => {});
        await callGowa(`/devices/${encodeURIComponent(device.gowa_device_id)}`, {
          method: 'DELETE',
        }).catch(() => {});
      } else {
        sandboxPairedDevices.delete(device.gowa_device_id);
      }

      await deleteDeviceRecord(device.id, req.user!.id);
      return res.json({ deleted: true, id: device.id });
    } catch (err) {
      console.error('Delete device error:', err);
      return res.status(500).json({ error: 'Failed to remove device' });
    }
  });

  app.get('/api/logs', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const logs = await listMessageLogs(req.user!.id, 100);
      return res.json({ logs });
    } catch (err) {
      console.error('Logs error:', err);
      return res.status(500).json({ error: 'Failed to load message logs' });
    }
  });

  app.get('/api/n8n/workflow', authMiddleware, (_req, res) => {
    try {
      const workflowPath = path.resolve(process.cwd(), 'n8n', 'multi-tenant-gowa-n8n.json');
      const content = fs.readFileSync(workflowPath, 'utf8');
      res.type('application/json').send(content);
    } catch (err) {
      console.error('Read n8n workflow error:', err);
      res.status(500).json({ error: 'Failed to load n8n workflow template' });
    }
  });

  // Authenticated tenant webhook simulator (exercises exact same atomic quota path without exposing INTERNAL_N8N_SECRET)
  app.post('/api/devices/:deviceId/test-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const senderPhone = String(req.body?.sender_phone || '+14155550133').trim();
    const messageText = String(req.body?.message_text || '').trim();

    if (!messageText) {
      return res.status(400).json({ error: 'Incoming message text is required.' });
    }

    try {
      const device = await findUserDevice(String(req.params.deviceId), req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      const authResult = await consumeMessageQuota(device.gowa_device_id, senderPhone, messageText);
      if (!authResult.allowed) {
        const status = authResult.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        const reasonMessage =
          authResult.reason === 'QUOTA_EXCEEDED'
            ? 'Monthly message quota exceeded. Upgrade your plan to resume automated replies.'
            : authResult.reason === 'BOT_INACTIVE'
              ? 'Bot automation is turned OFF for this device. Enable Bot ON to process webhooks.'
              : 'Subscription is not active for this device.';
        return res.status(status).json({
          allowed: false,
          reason: authResult.reason,
          error: reasonMessage,
          code: authResult.reason,
          remaining_quota: authResult.remaining_quota ?? 0,
        });
      }

      const matched = matchKeywordRule(messageText, authResult.keyword_rules || []);
      let replyText = '';
      let routeUsed: 'keyword' | 'ai_agent' | 'welcome' | 'none' = 'none';

      if (matched) {
        replyText = matched.reply;
        routeUsed = 'keyword';
      } else if (authResult.ai_enabled) {
        replyText = await generateAiReply(authResult.system_prompt || '', messageText);
        routeUsed = 'ai_agent';
      } else if (authResult.welcome_message) {
        replyText = authResult.welcome_message;
        routeUsed = 'welcome';
      }

      return res.json({
        allowed: true,
        route_used: routeUsed,
        matched_trigger: matched?.trigger || null,
        reply_text: replyText || 'No matching keyword rule (AI Agent requires Pro or Business).',
        remaining_quota: authResult.remaining_quota,
        messages_used_this_cycle: authResult.messages_used_this_cycle,
        monthly_message_limit: authResult.monthly_message_limit,
      });
    } catch (err) {
      console.error('Test webhook error:', err);
      return res.status(500).json({ error: 'Failed to simulate n8n webhook' });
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
      const result = await consumeMessageQuota(gowaDeviceId, senderPhone, messageText);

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
      console.error('Internal n8n authorize error:', err);
      return res.status(500).json({ error: 'Internal quota check failed' });
    }
  });

  // ============================================================================
  // Vite / Static Frontend Serving
  // ============================================================================

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RelayWA server running on http://0.0.0.0:${PORT} (db=${dbEngine})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
