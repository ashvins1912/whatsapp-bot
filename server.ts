import 'dotenv/config';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';
import {
  cancelPlanRequest,
  configureFieldEncryptionKey,
  consumeMessageQuota,
  countUserDevices,
  createDeviceRecord,
  createPlanRequest,
  createSessionRecord,
  createUserWithFreeSubscription,
  deleteDeviceRecord,
  findChannelWithSecretsBySlug,
  findUserByEmail,
  findUserById,
  findUserDevice,
  getSubscriptionByUserId,
  hasAnyAdmin,
  initDatabase,
  isSessionActiveByJti,
  listActiveUserSessions,
  listAllPlanRequestsForAdmin,
  listAllTenantsForAdmin,
  listMessageLogs,
  listSecurityEvents,
  listUserDevices,
  listUserPlanRequests,
  recordFailedLoginAttempt,
  recordSecurityEvent,
  resetLoginAttempts,
  reviewPlanRequest,
  revokeOtherUserSessions,
  revokeSessionByJti,
  rotateRefreshSession,
  updateDeviceConfig,
  updateDeviceConnection,
  updateSubscriptionPlan,
} from './server/db';
import {
  constantTimeDummyVerify,
  constantTimeEqualStrings,
  hashPasswordScrypt,
  sha256Hex,
  verifyPasswordHash,
} from './server/crypto';
import {
  PLAN_DEFINITIONS,
  canAddDevice,
  isValidChannelType,
  isValidPlanCode,
  matchKeywordRule,
  sanitizeGowaDeviceId,
  validateDeviceConfigForPlan,
  type ChannelType,
  type KeywordRule,
  type UserRole,
} from './src/lib/quotaRules';
import {
  extractInstagramEvents,
  extractTelegramUpdate,
  isOriginAllowed,
  verifyInstagramSignature,
  type ChannelCredentialsConfig,
} from './src/lib/channelHelpers';
import {
  computeLockoutRemainingSeconds,
  isValidUuid,
  validatePasswordStrength,
} from './src/lib/securityRules';

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const INTERNAL_N8N_SECRET = process.env.INTERNAL_N8N_SECRET || crypto.randomBytes(24).toString('hex');
const GOWA_BASE_URL = (process.env.GOWA_BASE_URL || '').trim().replace(/\/+$/, '');
const GOWA_BASIC_AUTH = (process.env.GOWA_BASIC_AUTH || '').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const JWT_ISSUER = 'relaywa-auth';
const JWT_AUDIENCE = 'relaywa-api';

configureFieldEncryptionKey(JWT_SECRET);

if (GOWA_BASE_URL) {
  try {
    const parsedGowa = new URL(GOWA_BASE_URL);
    if (
      parsedGowa.protocol !== 'https:' &&
      !(process.env.NODE_ENV !== 'production' && parsedGowa.protocol === 'http:')
    ) {
      throw new Error('GOWA_BASE_URL must use HTTPS in production');
    }
  } catch (err) {
    console.error('Invalid GOWA_BASE_URL:', err);
  }
}

interface AuthedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: UserRole;
    jti: string;
  };
  authMethod?: 'bearer' | 'cookie';
}

// Local GOWA sandbox state when GOWA_BASE_URL is not configured
const sandboxPairedDevices = new Map<string, { phone: string }>();

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

// Sliding-window IP rate limiter for authentication endpoints & public widget endpoints
const ipAuthHits = new Map<string, number[]>();
const ipWidgetHits = new Map<string, number[]>();

function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.ip || req.socket.remoteAddress || 'unknown';
}

function getIpHash(req: Request): string {
  return sha256Hex(`${getClientIp(req)}:${JWT_SECRET.slice(0, 16)}`);
}

function getUserAgentSummary(req: Request): string {
  const ua = String(req.headers['user-agent'] || 'Unknown Client').slice(0, 120);
  return ua.replace(/[\r\n]/g, ' ');
}

function authRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ipHash = getIpHash(req);
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 25;

  const history = (ipAuthHits.get(ipHash) || []).filter((ts) => now - ts < windowMs);
  if (history.length >= maxRequests) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: 'Too many authentication requests from this network. Please wait 60 seconds.',
      code: 'RATE_LIMITED',
    });
    return;
  }
  history.push(now);
  ipAuthHits.set(ipHash, history);
  next();
}

function widgetRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
  const ipHash = getIpHash(req);
  const now = Date.now();
  const windowMs = 60_000;
  const maxRequests = 60;

  const history = (ipWidgetHits.get(ipHash) || []).filter((ts) => now - ts < windowMs);
  if (history.length >= maxRequests) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({
      error: 'Too many chat messages from this browser. Please wait a moment.',
      code: 'RATE_LIMITED',
    });
    return;
  }
  history.push(now);
  ipWidgetHits.set(ipHash, history);
  next();
}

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

function buildCookieString(
  name: string,
  value: string,
  maxAgeSec: number,
  isSecure: boolean,
  cookiePath = '/'
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'HttpOnly',
    `Path=${cookiePath}`,
    `Max-Age=${maxAgeSec}`,
    isSecure ? 'SameSite=None' : 'SameSite=Strict',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

function setSessionCookies(
  req: Request,
  res: Response,
  accessToken: string,
  refreshToken: string
): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', [
    buildCookieString('relaywa_session', accessToken, ACCESS_TOKEN_TTL_SECONDS, isSecure, '/'),
    buildCookieString('relaywa_refresh', refreshToken, REFRESH_TOKEN_TTL_SECONDS, isSecure, '/api/auth'),
  ]);
}

function clearSessionCookies(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', [
    buildCookieString('relaywa_session', '', 0, isSecure, '/'),
    buildCookieString('relaywa_refresh', '', 0, isSecure, '/api/auth'),
  ]);
}

function signAccessToken(user: { id: string; email: string }, jti: string): string {
  return jwt.sign({ sub: user.id, email: user.email, jti }, JWT_SECRET, {
    algorithm: 'HS256',
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

async function issueNewSession(
  req: Request,
  res: Response,
  user: { id: string; email: string }
): Promise<string> {
  const jti = crypto.randomUUID();
  const refreshToken = crypto.randomBytes(32).toString('base64url');
  const expiresAtIso = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

  await createSessionRecord({
    userId: user.id,
    jti,
    refreshToken,
    ipHash: getIpHash(req),
    userAgentSummary: getUserAgentSummary(req),
    expiresAtIso,
  });

  const accessToken = signAccessToken(user, jti);
  setSessionCookies(req, res, accessToken, refreshToken);
  return accessToken;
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
    signal: AbortSignal.timeout(10_000),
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

async function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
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
    const decoded = jwt.verify(token, JWT_SECRET, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }) as { sub: string; email: string; jti?: string };

    if (!decoded.jti || !(await isSessionActiveByJti(decoded.jti))) {
      res.status(401).json({ error: 'Session has been revoked or expired' });
      return;
    }

    const userRecord = await findUserById(decoded.sub);
    if (!userRecord) {
      res.status(401).json({ error: 'Session user not found' });
      return;
    }

    req.user = {
      id: userRecord.id,
      email: userRecord.email,
      role: userRecord.role,
      jti: decoded.jti,
    };
    req.authMethod = authMethod;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

function adminMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}

function internalSecretMiddleware(req: Request, res: Response, next: NextFunction): void {
  const provided = String(req.headers['x-internal-secret'] || '');
  if (!constantTimeEqualStrings(INTERNAL_N8N_SECRET, provided)) {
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

async function executeChannelReply(params: {
  gowaDeviceId: string;
  senderPhone: string;
  messageText: string;
  idempotencyKey?: string;
}): Promise<
  | {
      allowed: true;
      deduplicated: boolean;
      route_used: 'keyword' | 'ai_agent' | 'welcome' | 'none';
      matched_trigger: string | null;
      reply_text: string;
      remaining_quota: number;
      messages_used_this_cycle: number;
      monthly_message_limit: number;
    }
  | {
      allowed: false;
      reason: string;
      deduplicated: boolean;
      remaining_quota: number;
    }
> {
  const authResult = await consumeMessageQuota(
    params.gowaDeviceId,
    params.senderPhone,
    params.messageText,
    params.idempotencyKey
  );
  if (!authResult.allowed) {
    return {
      allowed: false,
      reason: authResult.reason || 'BLOCKED',
      deduplicated: Boolean(authResult.deduplicated),
      remaining_quota: authResult.remaining_quota ?? 0,
    };
  }

  const matched = matchKeywordRule(params.messageText, authResult.keyword_rules || []);
  let replyText = '';
  let routeUsed: 'keyword' | 'ai_agent' | 'welcome' | 'none' = 'none';

  if (matched) {
    replyText = matched.reply;
    routeUsed = 'keyword';
  } else if (authResult.ai_enabled) {
    replyText = await generateAiReply(authResult.system_prompt || '', params.messageText);
    routeUsed = 'ai_agent';
  } else if (authResult.welcome_message) {
    replyText = authResult.welcome_message;
    routeUsed = 'welcome';
  }

  return {
    allowed: true,
    deduplicated: Boolean(authResult.deduplicated),
    route_used: routeUsed,
    matched_trigger: matched?.trigger || null,
    reply_text: replyText,
    remaining_quota: authResult.remaining_quota ?? 0,
    messages_used_this_cycle: authResult.messages_used_this_cycle ?? 0,
    monthly_message_limit: authResult.monthly_message_limit ?? 0,
  };
}

function getWidgetScriptSource(): string {
  return `(function(){
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var scriptEl = document.currentScript || document.querySelector('script[data-channel][src*="/widget.js"]');
  if (!scriptEl) return;
  var channel = (scriptEl.getAttribute('data-channel') || '').trim();
  if (!channel) return;
  var origin = '';
  try { origin = new URL(scriptEl.src, window.location.href).origin; } catch (e) { origin = window.location.origin; }

  var sessionKey = 'relaywa_widget_sid_' + channel;
  var sessionId = '';
  try {
    sessionId = window.localStorage.getItem(sessionKey) || '';
    if (!sessionId) {
      sessionId = 'web-' + Math.random().toString(36).slice(2, 10);
      window.localStorage.setItem(sessionKey, sessionId);
    }
  } catch (e) {
    sessionId = 'web-' + Math.random().toString(36).slice(2, 10);
  }

  var root = document.createElement('div');
  root.style.position = 'fixed';
  root.style.right = '20px';
  root.style.bottom = '20px';
  root.style.zIndex = '2147483000';
  root.style.fontFamily = 'system-ui, -apple-system, sans-serif';

  var panel = document.createElement('div');
  panel.style.display = 'none';
  panel.style.width = '340px';
  panel.style.maxWidth = 'calc(100vw - 32px)';
  panel.style.height = '440px';
  panel.style.maxHeight = 'calc(100vh - 96px)';
  panel.style.marginBottom = '12px';
  panel.style.background = '#ffffff';
  panel.style.border = '1px solid #e2e8f0';
  panel.style.borderRadius = '14px';
  panel.style.boxShadow = '0 16px 36px rgba(15, 23, 42, 0.16)';
  panel.style.flexDirection = 'column';
  panel.style.overflow = 'hidden';

  var header = document.createElement('div');
  header.style.background = '#0f172a';
  header.style.color = '#ffffff';
  header.style.padding = '12px 16px';
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.justifyContent = 'space-between';

  var titleSpan = document.createElement('span');
  titleSpan.style.fontWeight = '600';
  titleSpan.style.fontSize = '14px';
  titleSpan.textContent = 'Support Chat';

  var closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Close chat');
  closeBtn.style.background = 'transparent';
  closeBtn.style.border = 'none';
  closeBtn.style.color = '#cbd5e1';
  closeBtn.style.fontSize = '20px';
  closeBtn.style.cursor = 'pointer';
  closeBtn.style.lineHeight = '1';

  header.appendChild(titleSpan);
  header.appendChild(closeBtn);

  var messagesBox = document.createElement('div');
  messagesBox.style.flex = '1';
  messagesBox.style.overflowY = 'auto';
  messagesBox.style.padding = '14px';
  messagesBox.style.background = '#f8fafc';
  messagesBox.style.display = 'flex';
  messagesBox.style.flexDirection = 'column';
  messagesBox.style.gap = '8px';

  function appendBubble(text, fromUser) {
    var row = document.createElement('div');
    row.style.display = 'flex';
    row.style.justifyContent = fromUser ? 'flex-end' : 'flex-start';
    var bubble = document.createElement('div');
    bubble.textContent = text;
    bubble.style.maxWidth = '82%';
    bubble.style.padding = '9px 12px';
    bubble.style.borderRadius = '10px';
    bubble.style.fontSize = '13px';
    bubble.style.lineHeight = '1.45';
    bubble.style.whiteSpace = 'pre-wrap';
    bubble.style.background = fromUser ? '#059669' : '#ffffff';
    bubble.style.color = fromUser ? '#ffffff' : '#0f172a';
    if (!fromUser) bubble.style.border = '1px solid #e2e8f0';
    row.appendChild(bubble);
    messagesBox.appendChild(row);
    messagesBox.scrollTop = messagesBox.scrollHeight;
  }

  var form = document.createElement('form');
  form.style.display = 'flex';
  form.style.gap = '8px';
  form.style.padding = '10px';
  form.style.borderTop = '1px solid #e2e8f0';
  form.style.background = '#ffffff';

  var input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Type a message...';
  input.style.flex = '1';
  input.style.padding = '8px 10px';
  input.style.border = '1px solid #cbd5e1';
  input.style.borderRadius = '8px';
  input.style.fontSize = '13px';
  input.style.outline = 'none';

  var sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.textContent = 'Send';
  sendBtn.style.background = '#059669';
  sendBtn.style.color = '#ffffff';
  sendBtn.style.border = 'none';
  sendBtn.style.borderRadius = '8px';
  sendBtn.style.padding = '8px 14px';
  sendBtn.style.fontSize = '13px';
  sendBtn.style.fontWeight = '600';
  sendBtn.style.cursor = 'pointer';

  form.appendChild(input);
  form.appendChild(sendBtn);
  panel.appendChild(header);
  panel.appendChild(messagesBox);
  panel.appendChild(form);

  var launcher = document.createElement('button');
  launcher.type = 'button';
  launcher.textContent = 'Chat with us';
  launcher.style.background = '#059669';
  launcher.style.color = '#ffffff';
  launcher.style.border = 'none';
  launcher.style.borderRadius = '9999px';
  launcher.style.padding = '11px 18px';
  launcher.style.fontSize = '13px';
  launcher.style.fontWeight = '600';
  launcher.style.cursor = 'pointer';
  launcher.style.boxShadow = '0 8px 20px rgba(5, 150, 105, 0.35)';

  var initialized = false;
  function toggle(open) {
    panel.style.display = open ? 'flex' : 'none';
    if (open && !initialized) {
      initialized = true;
      fetch(origin + '/api/widget/' + encodeURIComponent(channel) + '/info')
        .then(function(r){ return r.json(); })
        .then(function(info){
          if (info && info.title) titleSpan.textContent = String(info.title);
          appendBubble((info && info.greeting) ? String(info.greeting) : 'Hi! How can we help you?', false);
        })
        .catch(function(){
          appendBubble('Hi! How can we help you?', false);
        });
    }
  }

  launcher.addEventListener('click', function(){ toggle(panel.style.display === 'none'); });
  closeBtn.addEventListener('click', function(){ toggle(false); });

  form.addEventListener('submit', function(ev){
    ev.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    appendBubble(text, true);
    sendBtn.disabled = true;
    fetch(origin + '/api/widget/' + encodeURIComponent(channel) + '/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_id: sessionId,
        client_msg_id: 'w-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        message_text: text
      })
    })
    .then(function(r){ return r.json(); })
    .then(function(res){
      appendBubble((res && res.reply_text) ? String(res.reply_text) : (res && res.error ? String(res.error) : 'Thanks for your message.'), false);
    })
    .catch(function(){
      appendBubble('Unable to reach chat service right now.', false);
    })
    .finally(function(){
      sendBtn.disabled = false;
    });
  });

  root.appendChild(panel);
  root.appendChild(launcher);
  document.body.appendChild(root);
})();`;
}

async function startServer() {
  const dbInfo = await initDatabase();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = buf;
      },
    })
  );

  // Global security headers & strict no-store cache control on APIs
  app.use((req, res, next) => {
    const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isSecure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      db: dbInfo.engine,
      db_ssl: dbInfo.sslActive,
      gowa_mode: GOWA_BASE_URL ? 'live' : 'sandbox',
    });
  });

  // ============================================================================
  // Auth & Revocable Session Routes
  // ============================================================================

  app.get('/api/auth/admin-status', async (_req, res) => {
    try {
      const configured = await hasAnyAdmin();
      return res.json({ admin_configured: configured });
    } catch (err) {
      console.error('Admin status error:', err);
      return res.status(500).json({ error: 'Failed to check admin setup status.' });
    }
  });

  app.post('/api/auth/claim-admin', authRateLimitMiddleware, async (req, res) => {
    try {
      if (await hasAnyAdmin()) {
        return res.status(409).json({
          error: 'An administrator account is already configured for this workspace.',
          code: 'ADMIN_ALREADY_EXISTS',
        });
      }

      const bootstrapPasscode = (process.env.ADMIN_BOOTSTRAP_PASSCODE || '').trim();
      if (bootstrapPasscode) {
        const providedPasscode = String(req.body?.passcode || '');
        if (!constantTimeEqualStrings(bootstrapPasscode, providedPasscode)) {
          return res.status(403).json({ error: 'Invalid admin bootstrap passcode.' });
        }
      }

      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const name = String(req.body?.name || '').trim();

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
        return res.status(400).json({ error: 'Please enter a valid administrator email address.' });
      }

      const strength = validatePasswordStrength(password);
      if (!strength.valid) {
        return res.status(400).json({
          error: `Password requirements not met: ${strength.errors.join(', ')}.`,
        });
      }

      if (!name || name.length < 2 || name.length > 120) {
        return res.status(400).json({ error: 'Please enter your full name (2-120 characters).' });
      }

      const existing = await findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const passwordHash = await hashPasswordScrypt(password);
      const { user, subscription } = await createUserWithFreeSubscription(
        email,
        passwordHash,
        name,
        'ADMIN'
      );
      const token = await issueNewSession(req, res, user);

      await recordSecurityEvent({
        userId: user.id,
        eventType: 'ADMIN_CLAIMED',
        ipHash: getIpHash(req),
        detail: 'First-run administrator account provisioned and bootstrap endpoint locked.',
      });

      return res.status(201).json({ token, user, subscription });
    } catch (err) {
      console.error('Claim admin error:', err);
      return res.status(500).json({ error: 'Failed to provision administrator account.' });
    }
  });

  app.post('/api/auth/register', authRateLimitMiddleware, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const name = String(req.body?.name || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      return res.status(400).json({
        error: `Password requirements not met: ${strength.errors.join(', ')}.`,
      });
    }

    if (!name || name.length < 2 || name.length > 120) {
      return res.status(400).json({ error: 'Please enter your full name (2-120 characters).' });
    }

    try {
      const existing = await findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      const passwordHash = await hashPasswordScrypt(password);
      const { user, subscription } = await createUserWithFreeSubscription(
        email,
        passwordHash,
        name,
        'USER'
      );
      const token = await issueNewSession(req, res, user);

      await recordSecurityEvent({
        userId: user.id,
        eventType: 'REGISTER_SUCCESS',
        ipHash: getIpHash(req),
        detail: 'Workspace registered with scrypt credentials and FREE subscription.',
      });

      return res.status(201).json({ token, user, subscription });
    } catch (err) {
      console.error('Register error:', err);
      return res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.post('/api/auth/login', authRateLimitMiddleware, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const ipHash = getIpHash(req);

    try {
      const user = await findUserByEmail(email);
      if (!user) {
        await constantTimeDummyVerify(password);
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const lockoutSeconds = computeLockoutRemainingSeconds(user.locked_until);
      if (lockoutSeconds > 0) {
        res.setHeader('Retry-After', String(lockoutSeconds));
        return res.status(429).json({
          error: `Account temporarily locked due to repeated failed attempts. Try again in ${Math.ceil(lockoutSeconds / 60)} minute(s).`,
          code: 'ACCOUNT_LOCKED',
        });
      }

      const check = await verifyPasswordHash(password, user.password_hash);
      if (!check.valid) {
        const failState = await recordFailedLoginAttempt(user.id, 5, 15);
        await recordSecurityEvent({
          userId: user.id,
          eventType: failState.lockedUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          ipHash,
          detail: failState.lockedUntil
            ? 'Account locked for 15 minutes after 5 consecutive failed logins.'
            : `Failed password attempt (${failState.attempts}/5).`,
        });
        if (failState.lockedUntil) {
          res.setHeader('Retry-After', '900');
          return res.status(429).json({
            error: 'Account locked for 15 minutes after 5 consecutive failed attempts.',
            code: 'ACCOUNT_LOCKED',
          });
        }
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const upgradedHash = check.needsRehash ? await hashPasswordScrypt(password) : undefined;
      await resetLoginAttempts(user.id, upgradedHash);

      const subscription = await getSubscriptionByUserId(user.id);
      const token = await issueNewSession(req, res, { id: user.id, email: user.email });

      await recordSecurityEvent({
        userId: user.id,
        eventType: 'LOGIN_SUCCESS',
        ipHash,
        detail: 'Authenticated with scrypt verification and revocable session issued.',
      });

      return res.json({
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          created_at: user.created_at,
        },
        subscription,
      });
    } catch (err) {
      console.error('Login error:', err);
      return res.status(500).json({ error: 'Failed to sign in.' });
    }
  });

  app.post('/api/auth/logout', async (req: AuthedRequest, res) => {
    try {
      const authHeader = String(req.headers.authorization || '');
      let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        token = parseCookies(req.headers.cookie).relaywa_session || '';
      }
      if (token) {
        try {
          const decoded = jwt.verify(token, JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
            ignoreExpiration: true,
          }) as { sub?: string; jti?: string };
          if (decoded.jti) {
            await revokeSessionByJti(decoded.jti);
          }
          if (decoded.sub) {
            await recordSecurityEvent({
              userId: decoded.sub,
              eventType: 'LOGOUT',
              ipHash: getIpHash(req),
              detail: 'Session revoked on sign out.',
            });
          }
        } catch {
          // Clear cookies even if token signature invalid
        }
      }
    } finally {
      clearSessionCookies(req, res);
      res.json({ ok: true });
    }
  });

  app.get('/api/auth/session', async (req: AuthedRequest, res) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const authHeader = String(req.headers.authorization || '');
      const accessToken =
        (authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
        cookies.relaywa_session ||
        '';

      if (accessToken) {
        try {
          const decoded = jwt.verify(accessToken, JWT_SECRET, {
            algorithms: ['HS256'],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE,
          }) as { sub: string; email: string; jti?: string };
          if (decoded.jti && (await isSessionActiveByJti(decoded.jti))) {
            const user = await findUserById(decoded.sub);
            if (user) {
              const subscription = await getSubscriptionByUserId(user.id);
              return res.json({
                authenticated: true,
                token: accessToken,
                user,
                subscription,
              });
            }
          }
        } catch {
          // Fall through to refresh token rotation if access token expired
        }
      }

      const refreshToken = cookies.relaywa_refresh || '';
      if (!refreshToken) {
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      const newJti = crypto.randomUUID();
      const newRefreshToken = crypto.randomBytes(32).toString('base64url');
      const newExpiresAtIso = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

      const rotated = await rotateRefreshSession({
        refreshToken,
        newJti,
        newRefreshToken,
        newExpiresAtIso,
      });

      if (rotated.status === 'reuse_detected') {
        clearSessionCookies(req, res);
        await recordSecurityEvent({
          userId: rotated.userId,
          eventType: 'TOKEN_REUSE_DETECTED',
          ipHash: getIpHash(req),
          detail: 'Revoked refresh token replay detected; all sessions terminated.',
        });
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      if (rotated.status !== 'rotated') {
        clearSessionCookies(req, res);
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      const user = await findUserById(rotated.userId);
      if (!user) {
        clearSessionCookies(req, res);
        return res.json({ authenticated: false, user: null, subscription: null });
      }

      const newAccessToken = signAccessToken(user, newJti);
      setSessionCookies(req, res, newAccessToken, newRefreshToken);
      const subscription = await getSubscriptionByUserId(user.id);

      return res.json({
        authenticated: true,
        token: newAccessToken,
        user,
        subscription,
      });
    } catch {
      return res.json({ authenticated: false, user: null, subscription: null });
    }
  });

  app.post('/api/auth/refresh', authRateLimitMiddleware, async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const refreshToken = cookies.relaywa_refresh || '';
    if (!refreshToken) {
      return res.status(401).json({ error: 'Refresh token missing' });
    }

    const newJti = crypto.randomUUID();
    const newRefreshToken = crypto.randomBytes(32).toString('base64url');
    const newExpiresAtIso = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000).toISOString();

    const rotated = await rotateRefreshSession({
      refreshToken,
      newJti,
      newRefreshToken,
      newExpiresAtIso,
    });

    if (rotated.status === 'reuse_detected') {
      clearSessionCookies(req, res);
      await recordSecurityEvent({
        userId: rotated.userId,
        eventType: 'TOKEN_REUSE_DETECTED',
        ipHash: getIpHash(req),
        detail: 'Revoked refresh token replay detected; all sessions terminated.',
      });
      return res.status(401).json({ error: 'Session compromised; please sign in again.' });
    }

    if (rotated.status !== 'rotated') {
      clearSessionCookies(req, res);
      return res.status(401).json({ error: 'Invalid or expired refresh session' });
    }

    const user = await findUserById(rotated.userId);
    if (!user) {
      clearSessionCookies(req, res);
      return res.status(401).json({ error: 'User not found' });
    }

    const accessToken = signAccessToken(user, newJti);
    setSessionCookies(req, res, accessToken, newRefreshToken);
    return res.json({ token: accessToken });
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

  // ============================================================================
  // Security Posture, Session Management & Audit Trail
  // ============================================================================

  app.get('/api/security/overview', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const [sessions, auditLogs] = await Promise.all([
        listActiveUserSessions(req.user!.id, req.user!.jti),
        listSecurityEvents(req.user!.id, 40),
      ]);
      const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';

      return res.json({
        active_sessions: sessions,
        audit_logs: auditLogs,
        posture: {
          db_engine: dbInfo.engine,
          db_ssl_active: dbInfo.sslActive,
          field_encryption: 'AES-256-GCM (enc:v1)',
          key_management: process.env.DATA_ENCRYPTION_KEY
            ? 'Dedicated Env Key Active'
            : 'Ephemeral Session Key (set DATA_ENCRYPTION_KEY)',
          password_kdf: 'scrypt (N=16384, r=8, p=1)',
          session_model: '15m HS256 JWT (jti-verified) + Rotating HttpOnly Refresh',
          transport_tls: isSecure,
          brute_force_lockout: '5 attempts / 15m lock + sliding IP limit',
        },
      });
    } catch (err) {
      console.error('Security overview error:', err);
      return res.status(500).json({ error: 'Failed to load security overview' });
    }
  });

  app.post('/api/security/sessions/revoke-others', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const revokedCount = await revokeOtherUserSessions(req.user!.id, req.user!.jti);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'SESSIONS_REVOKED_OTHERS',
        ipHash: getIpHash(req),
        detail: `Revoked ${revokedCount} other active session(s).`,
      });
      return res.json({ revoked_count: revokedCount });
    } catch (err) {
      console.error('Revoke sessions error:', err);
      return res.status(500).json({ error: 'Failed to revoke sessions' });
    }
  });

  // ============================================================================
  // Subscription Routes
  // ============================================================================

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

    if (planCodeRaw !== 'FREE') {
      return res.status(403).json({
        error: 'Pro and Business plans are granted for free after Administrator approval. Please submit an access request.',
        code: 'ADMIN_APPROVAL_REQUIRED',
      });
    }

    try {
      const plan = PLAN_DEFINITIONS.FREE;
      const deviceCount = await countUserDevices(req.user!.id);
      if (deviceCount > plan.max_devices) {
        return res.status(409).json({
          error: `You currently have ${deviceCount} devices. Remove ${deviceCount - plan.max_devices} device(s) before switching to ${plan.name}.`,
        });
      }

      const subscription = await updateSubscriptionPlan(req.user!.id, 'FREE');
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'PLAN_DOWNGRADED_FREE',
        ipHash: getIpHash(req),
        detail: `Subscription switched to FREE (${plan.monthly_message_limit} replies/mo).`,
      });

      return res.json({
        subscription,
        checkout: {
          provider: 'self_service_free',
          status: 'completed',
          plan_code: 'FREE',
          amount_usd: 0,
        },
      });
    } catch (err) {
      console.error('Switch to FREE error:', err);
      return res.status(500).json({ error: 'Failed to update subscription plan' });
    }
  });

  // ============================================================================
  // Free-Access Plan Approval Requests (User & Admin RBAC)
  // ============================================================================

  app.get('/api/subscription/requests', authMiddleware, async (req: AuthedRequest, res) => {
    try {
      const requests = await listUserPlanRequests(req.user!.id);
      return res.json({ requests });
    } catch (err) {
      console.error('List plan requests error:', err);
      return res.status(500).json({ error: 'Failed to load plan requests' });
    }
  });

  app.post('/api/subscription/request-upgrade', authMiddleware, async (req: AuthedRequest, res) => {
    const requestedPlan = String(req.body?.requested_plan || '').toUpperCase();
    const userNote = String(req.body?.user_note || '').trim();

    if (requestedPlan !== 'PRO' && requestedPlan !== 'BUSINESS') {
      return res.status(400).json({ error: 'requested_plan must be PRO or BUSINESS.' });
    }

    if (userNote.length < 3 || userNote.length > 500) {
      return res.status(400).json({
        error: 'Please enter a short note describing your WhatsApp bot use case (3-500 characters).',
      });
    }

    try {
      const currentSub = await getSubscriptionByUserId(req.user!.id);
      if (currentSub?.plan_code === requestedPlan) {
        return res.status(409).json({ error: `Your workspace is already on the ${requestedPlan} plan.` });
      }

      const planRequest = await createPlanRequest(req.user!.id, requestedPlan, userNote);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'PLAN_REQUEST_SUBMITTED',
        ipHash: getIpHash(req),
        detail: `Submitted free-access request for ${requestedPlan} plan.`,
      });

      return res.status(201).json({ request: planRequest });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'PENDING_REQUEST_EXISTS') {
        return res.status(409).json({
          error: 'You already have a pending access request awaiting Administrator review.',
          code: 'PENDING_REQUEST_EXISTS',
        });
      }
      console.error('Submit plan request error:', err);
      return res.status(500).json({ error: 'Failed to submit plan access request' });
    }
  });

  app.delete('/api/subscription/requests/:requestId', authMiddleware, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '');
    if (!isValidUuid(requestId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }

    try {
      const cancelled = await cancelPlanRequest(requestId, req.user!.id);
      if (!cancelled) {
        return res.status(404).json({ error: 'Pending request not found' });
      }
      return res.json({ cancelled: true });
    } catch (err) {
      console.error('Cancel plan request error:', err);
      return res.status(500).json({ error: 'Failed to cancel plan request' });
    }
  });

  app.get('/api/admin/requests', authMiddleware, adminMiddleware, async (_req: AuthedRequest, res) => {
    try {
      const [requests, tenants] = await Promise.all([
        listAllPlanRequestsForAdmin(),
        listAllTenantsForAdmin(),
      ]);
      return res.json({ requests, tenants });
    } catch (err) {
      console.error('Admin overview error:', err);
      return res.status(500).json({ error: 'Failed to load admin approvals queue' });
    }
  });

  app.post('/api/admin/requests/:requestId/approve', authMiddleware, adminMiddleware, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '');
    if (!isValidUuid(requestId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    const adminNote = String(req.body?.admin_note || 'Approved for free access').trim().slice(0, 500);

    try {
      const updated = await reviewPlanRequest({
        requestId,
        adminUserId: req.user!.id,
        decision: 'APPROVED',
        adminNote,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Pending access request not found or already reviewed.' });
      }

      await Promise.all([
        recordSecurityEvent({
          userId: req.user!.id,
          eventType: 'ADMIN_APPROVED_PLAN',
          ipHash: getIpHash(req),
          detail: `Approved ${updated.requested_plan} access request (${updated.id}).`,
        }),
        recordSecurityEvent({
          userId: updated.user_id,
          eventType: 'PLAN_APPROVED_BY_ADMIN',
          ipHash: getIpHash(req),
          detail: `Administrator granted free ${updated.requested_plan} plan access.`,
        }),
      ]);

      return res.json({ request: updated });
    } catch (err) {
      console.error('Admin approve request error:', err);
      return res.status(500).json({ error: 'Failed to approve access request' });
    }
  });

  app.post('/api/admin/requests/:requestId/reject', authMiddleware, adminMiddleware, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '');
    if (!isValidUuid(requestId)) {
      return res.status(400).json({ error: 'Invalid request identifier' });
    }
    const adminNote = String(req.body?.admin_note || 'Request declined by administrator').trim().slice(0, 500);

    try {
      const updated = await reviewPlanRequest({
        requestId,
        adminUserId: req.user!.id,
        decision: 'REJECTED',
        adminNote,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Pending access request not found or already reviewed.' });
      }

      await Promise.all([
        recordSecurityEvent({
          userId: req.user!.id,
          eventType: 'ADMIN_REJECTED_PLAN',
          ipHash: getIpHash(req),
          detail: `Declined ${updated.requested_plan} access request (${updated.id}).`,
        }),
        recordSecurityEvent({
          userId: updated.user_id,
          eventType: 'PLAN_REJECTED_BY_ADMIN',
          ipHash: getIpHash(req),
          detail: `Administrator declined ${updated.requested_plan} request: ${adminNote}`,
        }),
      ]);

      return res.json({ request: updated });
    } catch (err) {
      console.error('Admin reject request error:', err);
      return res.status(500).json({ error: 'Failed to reject access request' });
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
        return res.status(402).json({ error: 'Active subscription required to register channels.' });
      }

      const rawType = String(req.body?.channel_type || 'WHATSAPP_GOWA').toUpperCase();
      if (!isValidChannelType(rawType)) {
        return res.status(400).json({ error: 'Unsupported channel_type.' });
      }
      const channelType: ChannelType = rawType;

      const currentCount = await countUserDevices(req.user!.id);
      if (!canAddDevice(currentCount, sub.max_devices)) {
        return res.status(402).json({
          error: `Channel limit reached (${currentCount}/${sub.max_devices}). Upgrade your plan to add another bot channel.`,
          code: 'DEVICE_LIMIT_EXCEEDED',
        });
      }

      const defaultPrefix =
        channelType === 'TELEGRAM'
          ? 'tg'
          : channelType === 'INSTAGRAM'
            ? 'ig'
            : channelType === 'WEB_WIDGET'
              ? 'web'
              : 'wa';

      const slug = sanitizeGowaDeviceId(String(req.body?.label || defaultPrefix)) || defaultPrefix;
      const gowaDeviceId = `${slug}-${crypto.randomBytes(3).toString('hex')}`;

      if (channelType === 'WHATSAPP_GOWA' && GOWA_BASE_URL) {
        await callGowa('/devices', {
          method: 'POST',
          body: JSON.stringify({ device_id: gowaDeviceId }),
        });
      }

      const initialStatus =
        channelType === 'WHATSAPP_GOWA'
          ? 'QR_READY'
          : channelType === 'WEB_WIDGET'
            ? 'CONNECTED'
            : 'DISCONNECTED';

      const initialConfig: ChannelCredentialsConfig =
        channelType === 'WEB_WIDGET'
          ? {
              allowed_origins: '*',
              widget_title: 'RelayWA Support',
              widget_greeting: 'Hi! Ask a question or try a keyword like pricing.',
            }
          : {};

      const device = await createDeviceRecord(
        req.user!.id,
        gowaDeviceId,
        channelType,
        initialStatus,
        initialConfig
      );
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_CREATED',
        ipHash: getIpHash(req),
        detail: `Provisioned ${channelType} channel ${gowaDeviceId}.`,
      });

      return res.status(201).json({ device });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Create device error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to register bot channel' });
    }
  });

  app.get('/api/devices/:deviceId/qr', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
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
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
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
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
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
          ? req.body.system_prompt.slice(0, 4000)
          : device.system_prompt;
      const welcomeMessage =
        typeof req.body?.welcome_message === 'string'
          ? req.body.welcome_message.slice(0, 1000)
          : device.welcome_message;
      const rawRules = Array.isArray(req.body?.keyword_rules)
        ? req.body.keyword_rules.slice(0, 50)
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

      const rawCreds =
        req.body?.channel_credentials && typeof req.body.channel_credentials === 'object'
          ? (req.body.channel_credentials as Record<string, unknown>)
          : undefined;

      const channelCredentials: Partial<ChannelCredentialsConfig> | undefined = rawCreds
        ? {
            telegram_bot_token:
              typeof rawCreds.telegram_bot_token === 'string'
                ? rawCreds.telegram_bot_token.slice(0, 300)
                : undefined,
            telegram_webhook_secret:
              typeof rawCreds.telegram_webhook_secret === 'string'
                ? rawCreds.telegram_webhook_secret.slice(0, 300)
                : undefined,
            instagram_page_id:
              typeof rawCreds.instagram_page_id === 'string'
                ? rawCreds.instagram_page_id.slice(0, 120)
                : undefined,
            instagram_access_token:
              typeof rawCreds.instagram_access_token === 'string'
                ? rawCreds.instagram_access_token.slice(0, 500)
                : undefined,
            instagram_verify_token:
              typeof rawCreds.instagram_verify_token === 'string'
                ? rawCreds.instagram_verify_token.slice(0, 150)
                : undefined,
            instagram_app_secret:
              typeof rawCreds.instagram_app_secret === 'string'
                ? rawCreds.instagram_app_secret.slice(0, 300)
                : undefined,
            allowed_origins:
              typeof rawCreds.allowed_origins === 'string'
                ? rawCreds.allowed_origins.slice(0, 1000)
                : undefined,
            widget_title:
              typeof rawCreds.widget_title === 'string'
                ? rawCreds.widget_title.slice(0, 80)
                : undefined,
            widget_greeting:
              typeof rawCreds.widget_greeting === 'string'
                ? rawCreds.widget_greeting.slice(0, 240)
                : undefined,
          }
        : undefined;

      let updated = await updateDeviceConfig(device.id, req.user!.id, {
        bot_active: botActive,
        welcome_message: welcomeMessage,
        system_prompt: systemPrompt,
        keyword_rules: sanitizedRules,
        channel_credentials: channelCredentials,
      });

      if (updated) {
        if (updated.channel_type === 'TELEGRAM' && updated.channel_summary.has_telegram_token) {
          await updateDeviceConnection(updated.id, 'CONNECTED', 'Telegram Bot');
          updated = await findUserDevice(updated.id, req.user!.id);
        } else if (
          updated.channel_type === 'INSTAGRAM' &&
          updated.channel_summary.has_instagram_token &&
          updated.channel_summary.instagram_page_id
        ) {
          await updateDeviceConnection(
            updated.id,
            'CONNECTED',
            `IG:${updated.channel_summary.instagram_page_id}`
          );
          updated = await findUserDevice(updated.id, req.user!.id);
        }
      }

      return res.json({ device: updated });
    } catch (err) {
      console.error('Device config update error:', err);
      return res.status(500).json({ error: 'Failed to save bot configuration' });
    }
  });

  app.post('/api/devices/:deviceId/telegram-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device || device.channel_type !== 'TELEGRAM') {
        return res.status(404).json({ error: 'Telegram bot channel not found' });
      }
      const found = await findChannelWithSecretsBySlug(device.gowa_device_id);
      const token = found?.secrets.telegram_bot_token?.trim() || '';
      if (!token) {
        return res.status(400).json({ error: 'Save your Telegram Bot Token first before syncing webhook.' });
      }

      const publicBase = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
      const proto = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
      const hostBase = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000'}`;
      const baseUrl = publicBase && publicBase !== 'MY_APP_URL' ? publicBase : hostBase;
      const webhookUrl = `${baseUrl}/api/webhooks/telegram/${encodeURIComponent(device.gowa_device_id)}`;

      if (!webhookUrl.startsWith('https://') || webhookUrl.includes('localhost') || webhookUrl.includes('127.0.0.1')) {
        return res.json({
          ok: true,
          registered: false,
          webhook_url: webhookUrl,
          message:
            'Telegram setWebhook requires a public HTTPS URL. Copy this webhook URL and click Sync once deployed on HTTPS.',
        });
      }

      const tgRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          ...(found?.secrets.telegram_webhook_secret
            ? { secret_token: found.secrets.telegram_webhook_secret }
            : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const tgJson = (await tgRes.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!tgRes.ok || !tgJson.ok) {
        return res.status(502).json({
          error: tgJson.description || 'Telegram setWebhook failed',
          webhook_url: webhookUrl,
        });
      }

      return res.json({
        ok: true,
        registered: true,
        webhook_url: webhookUrl,
        message: 'Telegram webhook registered with Bot API.',
      });
    } catch (err) {
      console.error('Telegram setWebhook error:', err);
      return res.status(500).json({ error: 'Failed to sync Telegram webhook' });
    }
  });

  app.delete('/api/devices/:deviceId', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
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
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_DELETED',
        ipHash: getIpHash(req),
        detail: `Removed GOWA device ${device.gowa_device_id}.`,
      });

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

  app.post('/api/devices/:deviceId/test-webhook', authMiddleware, async (req: AuthedRequest, res) => {
    const deviceId = String(req.params.deviceId || '');
    if (!isValidUuid(deviceId)) {
      return res.status(400).json({ error: 'Invalid device identifier' });
    }

    const senderPhone = String(req.body?.sender_phone || '+14155550133').trim().slice(0, 32);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || req.body?.idempotency_key || req.body?.message_id || ''
    ).trim();

    if (!messageText) {
      return res.status(400).json({ error: 'Incoming message text is required.' });
    }

    try {
      const device = await findUserDevice(deviceId, req.user!.id);
      if (!device) {
        return res.status(404).json({ error: 'Device not found' });
      }

      const result = await executeChannelReply({
        gowaDeviceId: device.gowa_device_id,
        senderPhone,
        messageText,
        idempotencyKey: idempotencyKey || undefined,
      });

      if (!result.allowed) {
        if (result.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            matched_trigger: null,
            reply_text: 'No matching keyword rule (AI Agent disabled on Free tier — zero quota consumed).',
            remaining_quota: result.remaining_quota,
          });
        }
        const status = result.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        const reasonMessage =
          result.reason === 'QUOTA_EXCEEDED'
            ? 'Monthly message quota exceeded. Request a higher plan to resume automated replies.'
            : result.reason === 'BOT_INACTIVE'
              ? 'Bot automation is turned OFF for this channel. Enable Bot ON to process webhooks.'
              : 'Subscription is not active for this channel.';
        return res.status(status).json({
          allowed: false,
          reason: result.reason,
          error: reasonMessage,
          code: result.reason,
          remaining_quota: result.remaining_quota,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: result.deduplicated,
        route_used: result.route_used,
        matched_trigger: result.matched_trigger,
        reply_text: result.reply_text || 'No matching keyword rule (AI Agent requires Pro or Business).',
        remaining_quota: result.remaining_quota,
        messages_used_this_cycle: result.messages_used_this_cycle,
        monthly_message_limit: result.monthly_message_limit,
      });
    } catch (err) {
      console.error('Test webhook error:', err);
      return res.status(500).json({ error: 'Failed to simulate n8n webhook' });
    }
  });

  // ============================================================================
  // Omnichannel Webhooks: Telegram, Instagram DM & Embeddable Web Chat Widget
  // ============================================================================

  app.post('/api/webhooks/telegram/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'TELEGRAM') {
        return res.status(404).json({ error: 'Telegram channel not found' });
      }

      const expectedSecret = found.secrets.telegram_webhook_secret?.trim() || '';
      if (expectedSecret) {
        const providedSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
        if (!constantTimeEqualStrings(expectedSecret, providedSecret)) {
          return res.status(401).json({ error: 'Invalid Telegram webhook secret token' });
        }
      }

      const update = extractTelegramUpdate(req.body);
      if (!update) {
        return res.json({ ok: true, ignored: true });
      }

      const reply = await executeChannelReply({
        gowaDeviceId: found.device.gowa_device_id,
        senderPhone: update.senderLabel,
        messageText: update.text,
        idempotencyKey: `tg:${slug}:${update.updateId}`,
      });

      let dispatched = false;
      if (reply.allowed && reply.reply_text && found.secrets.telegram_bot_token?.trim()) {
        try {
          const tgResp = await fetch(
            `https://api.telegram.org/bot${found.secrets.telegram_bot_token.trim()}/sendMessage`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: update.chatId,
                text: reply.reply_text,
              }),
              signal: AbortSignal.timeout(8000),
            }
          );
          dispatched = tgResp.ok;
        } catch (err) {
          console.warn('Telegram outbound dispatch warning:', err);
        }
      }

      return res.json({
        ok: true,
        allowed: reply.allowed,
        dispatched,
        ...(reply.allowed
          ? {
              route_used: reply.route_used,
              reply_text: reply.reply_text,
              remaining_quota: reply.remaining_quota,
            }
          : { reason: reply.reason, remaining_quota: reply.remaining_quota }),
      });
    } catch (err) {
      console.error('Telegram webhook error:', err);
      return res.status(500).json({ error: 'Failed to process Telegram webhook' });
    }
  });

  app.get('/api/webhooks/instagram/:slug', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'INSTAGRAM') {
        return res.status(404).send('Instagram channel not found');
      }

      const mode = String(req.query['hub.mode'] || '');
      const verifyToken = String(req.query['hub.verify_token'] || '');
      const challenge = String(req.query['hub.challenge'] || '');
      const expectedVerifyToken = found.secrets.instagram_verify_token?.trim() || '';

      if (
        mode === 'subscribe' &&
        expectedVerifyToken &&
        constantTimeEqualStrings(expectedVerifyToken, verifyToken)
      ) {
        return res.status(200).send(challenge);
      }
      return res.status(403).send('Verification failed');
    } catch (err) {
      console.error('Instagram verify error:', err);
      return res.status(500).send('Verification error');
    }
  });

  app.post('/api/webhooks/instagram/:slug', async (req: RawBodyRequest, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'INSTAGRAM') {
        return res.status(404).json({ error: 'Instagram channel not found' });
      }

      const appSecret = found.secrets.instagram_app_secret?.trim() || '';
      if (appSecret) {
        const sigHeader = String(req.headers['x-hub-signature-256'] || '');
        const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), 'utf8');
        if (!verifyInstagramSignature(rawBody, sigHeader, appSecret)) {
          return res.status(401).json({ error: 'Invalid Instagram webhook signature' });
        }
      }

      const events = extractInstagramEvents(req.body);
      const results: Array<{
        sender_id: string;
        allowed: boolean;
        route_used?: string;
        reason?: string;
        dispatched: boolean;
      }> = [];

      for (const evt of events) {
        const reply = await executeChannelReply({
          gowaDeviceId: found.device.gowa_device_id,
          senderPhone: `ig:${evt.senderId}`,
          messageText: evt.text,
          idempotencyKey: `ig:${slug}:${evt.messageId}`,
        });

        let dispatched = false;
        if (reply.allowed && reply.reply_text && found.secrets.instagram_access_token?.trim()) {
          try {
            const igResp = await fetch('https://graph.facebook.com/v21.0/me/messages', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${found.secrets.instagram_access_token.trim()}`,
              },
              body: JSON.stringify({
                recipient: { id: evt.senderId },
                message: { text: reply.reply_text },
              }),
              signal: AbortSignal.timeout(8000),
            });
            dispatched = igResp.ok;
          } catch (err) {
            console.warn('Instagram outbound dispatch warning:', err);
          }
        }

        results.push({
          sender_id: evt.senderId,
          allowed: reply.allowed,
          route_used: reply.allowed ? reply.route_used : undefined,
          reason: !reply.allowed ? reply.reason : undefined,
          dispatched,
        });
      }

      return res.json({ ok: true, processed: results.length, results });
    } catch (err) {
      console.error('Instagram webhook error:', err);
      return res.status(500).json({ error: 'Failed to process Instagram webhook' });
    }
  });

  app.get('/widget.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/javascript').send(getWidgetScriptSource());
  });

  app.options(['/api/widget/:slug/info', '/api/widget/:slug/message'], async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const found = await findChannelWithSecretsBySlug(slug);
    if (!found || found.device.channel_type !== 'WEB_WIDGET') {
      return res.status(404).end();
    }
    const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
    if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
      return res.status(403).end();
    }
    res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(204).end();
  });

  app.get('/api/widget/:slug/info', async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'WEB_WIDGET') {
        return res.status(404).json({ error: 'Web widget channel not found' });
      }
      const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
      if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
        return res.status(403).json({ error: 'Origin not allowlisted for this widget' });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
      res.setHeader('Vary', 'Origin');
      return res.json({
        channel: found.device.gowa_device_id,
        title: found.device.channel_summary.widget_title,
        greeting: found.device.channel_summary.widget_greeting,
        bot_active: found.device.bot_active,
        status: found.device.connection_status,
      });
    } catch (err) {
      console.error('Widget info error:', err);
      return res.status(500).json({ error: 'Failed to load chat widget configuration' });
    }
  });

  app.post('/api/widget/:slug/message', widgetRateLimitMiddleware, async (req, res) => {
    const slug = String(req.params.slug || '').trim();
    const sessionId = String(req.body?.session_id || 'visitor').trim().slice(0, 48) || 'visitor';
    const clientMsgId = String(req.body?.client_msg_id || '').trim().slice(0, 64);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);

    if (!messageText) {
      return res.status(400).json({ error: 'Message text is required.' });
    }

    try {
      const found = await findChannelWithSecretsBySlug(slug);
      if (!found || found.device.channel_type !== 'WEB_WIDGET') {
        return res.status(404).json({ error: 'Web widget channel not found' });
      }

      const originHeader = req.headers.origin ? String(req.headers.origin) : undefined;
      if (!isOriginAllowed(originHeader, found.secrets.allowed_origins || '*')) {
        return res.status(403).json({ error: 'Origin not allowlisted for this widget' });
      }
      res.setHeader('Access-Control-Allow-Origin', originHeader || '*');
      res.setHeader('Vary', 'Origin');

      const result = await executeChannelReply({
        gowaDeviceId: found.device.gowa_device_id,
        senderPhone: `web:${sessionId}`,
        messageText,
        idempotencyKey: clientMsgId ? `web:${slug}:${sessionId}:${clientMsgId}` : undefined,
      });

      if (!result.allowed) {
        if (result.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            reply_text: 'Thanks for reaching out! Try a configured keyword or upgrade to Pro/Business for AI responses.',
            remaining_quota: result.remaining_quota,
          });
        }
        const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        return res.status(statusCode).json({
          allowed: false,
          reason: result.reason,
          error:
            result.reason === 'QUOTA_EXCEEDED'
              ? 'Monthly message quota reached for this workspace.'
              : 'Chat automation is currently paused for this widget.',
          remaining_quota: result.remaining_quota,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: result.deduplicated,
        route_used: result.route_used,
        matched_trigger: result.matched_trigger,
        reply_text: result.reply_text || 'Message received.',
        remaining_quota: result.remaining_quota,
      });
    } catch (err) {
      console.error('Widget message error:', err);
      return res.status(500).json({ error: 'Failed to process web chat message' });
    }
  });

  // ============================================================================
  // Internal n8n Enforcement Endpoint (Protected by x-internal-secret)
  // ============================================================================

  app.post('/api/internal/n8n/authorize-and-reply', internalSecretMiddleware, async (req, res) => {
    const gowaDeviceId = String(req.body?.gowa_device_id || '').trim().slice(0, 100);
    const senderPhone = String(req.body?.sender_phone || '').trim().slice(0, 40);
    const messageText = String(req.body?.message_text || '').trim().slice(0, 1000);
    const idempotencyKey = String(
      req.headers['x-idempotency-key'] || req.body?.message_id || req.body?.idempotency_key || ''
    ).trim();

    if (!gowaDeviceId || !senderPhone) {
      return res.status(400).json({ error: 'gowa_device_id and sender_phone are required' });
    }

    try {
      const result = await consumeMessageQuota(
        gowaDeviceId,
        senderPhone,
        messageText,
        idempotencyKey || undefined
      );

      if (!result.allowed) {
        const statusCode = result.reason === 'QUOTA_EXCEEDED' ? 429 : 200;
        return res.status(statusCode).json({
          allowed: false,
          reason: result.reason,
          deduplicated: Boolean(result.deduplicated),
          remaining_quota: result.remaining_quota ?? 0,
        });
      }

      return res.json({
        allowed: true,
        deduplicated: Boolean(result.deduplicated),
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
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ error: 'API route not found' });
        }
        return res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      console.warn(`Static UI directory not found at ${distPath}; run "npm run build" first.`);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `RelayWA server running on http://0.0.0.0:${PORT} (db=${dbInfo.engine}, ssl=${dbInfo.sslActive})`
    );
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
