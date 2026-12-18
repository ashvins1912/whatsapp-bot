import 'dotenv/config';
import { tenantScope, systemScope } from './tenantScope';
import { validateVoiceUrl } from './voiceReply.mjs';
import { validateN8nInboundUrl } from './gowaWebhook.mjs';
import crypto from 'node:crypto';
import { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { configureFieldEncryptionKey, createSessionRecord, findUserById, isSessionActiveByJti } from './db';
import { constantTimeEqualStrings, sha256Hex } from './crypto';
import { normalizeGowaBaseUrl, type GowaClientContext } from './gowaClient';
import { type UserRole } from '../src/lib/quotaRules';
import { isValidCurrencyCode, resolveGeoCurrencyContext, type SupportedCurrencyCode } from '../src/lib/geoCurrency';

export const PORT = Number(process.env.PORT || 3000);
export const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
export const INTERNAL_N8N_SECRET = process.env.INTERNAL_N8N_SECRET || crypto.randomBytes(24).toString('hex');
export const GOWA_BASE_URL = normalizeGowaBaseUrl(process.env.GOWA_BASE_URL || '');
export const GOWA_WEBHOOK_SECRET = process.env.WHATSAPP_WEBHOOK_SECRET || '';
export type InboundRelayMode = 'direct' | 'nodered' | 'n8n';
export const N8N_BYPASS_ENABLED = process.env.N8N_BYPASS_ENABLED === 'true';
const rawRelayMode = (process.env.INBOUND_RELAY_MODE || '').trim().toLowerCase();
export const INBOUND_RELAY_MODE: InboundRelayMode =
  N8N_BYPASS_ENABLED || rawRelayMode === 'direct'
    ? 'direct'
    : rawRelayMode === 'nodered' || (rawRelayMode !== 'n8n' && Boolean(process.env.NODERED_INBOUND_URL?.trim()))
      ? 'nodered'
      : 'n8n';
function parseRelayInboundUrl(
  envName: 'NODERED_INBOUND_URL' | 'N8N_INBOUND_URL',
  rawValue?: string
): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return '';
  const normalized = trimmed.replace(/\/+$/, '');
  try {
    return validateN8nInboundUrl(normalized);
  } catch {
    throw new Error(
      `Invalid ${envName}: must be http(s)://<host>/webhook/relaywa-managed-gowa-inbound with no credentials or query string (or set N8N_BYPASS_ENABLED=true)`
    );
  }
}

export const NODERED_INBOUND_URL =
  INBOUND_RELAY_MODE === 'nodered'
    ? parseRelayInboundUrl('NODERED_INBOUND_URL', process.env.NODERED_INBOUND_URL)
    : '';
export const N8N_INBOUND_URL =
  INBOUND_RELAY_MODE === 'n8n'
    ? parseRelayInboundUrl('N8N_INBOUND_URL', process.env.N8N_INBOUND_URL)
    : '';
export const ACTIVE_INBOUND_RELAY_URL =
  INBOUND_RELAY_MODE === 'nodered' ? NODERED_INBOUND_URL : N8N_INBOUND_URL;
export const GOWA_BASIC_AUTH = (process.env.GOWA_BASIC_AUTH || '').trim();
export const SELF_KEYWORD_REPLIES_ENABLED = process.env.SELF_KEYWORD_REPLIES_ENABLED !== 'false';
export const OWNER_COMMANDS_ENABLED = process.env.OWNER_COMMANDS_ENABLED !== 'false';
export const VOICE_ENABLED = process.env.VOICE_ENABLED === 'true';
export const VOICE_URL = process.env.VOICE_URL || '';
export const VOICE_INTERNAL_SECRET = process.env.VOICE_INTERNAL_SECRET || '';
if (VOICE_ENABLED) validateVoiceUrl(VOICE_URL, VOICE_INTERNAL_SECRET);
export const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const JWT_ISSUER = 'relaywa-auth';
export const JWT_AUDIENCE = 'relaywa-api';

configureFieldEncryptionKey(JWT_SECRET);

if (process.env.GOWA_TLS_REQUIRED === 'true') {
  if (!GOWA_BASE_URL.startsWith('https://') || !process.env.GOWA_TLS_CA_PEM?.trim() || !process.env.GOWA_TLS_PINS?.trim()) {
    throw new Error('Pinned GOWA HTTPS requires URL, trust certificate and public key pins');
  }
  if (process.env.GOWA_TLS_PINS.split(',').some(p => !/^sha256\/[A-Za-z0-9+/]{43}=$/.test(p.trim()))) throw new Error('Invalid GOWA TLS pin configuration');
}
export const allowedOrigins = new Set((process.env.CORS_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean));
if (process.env.NODE_ENV === 'production' && process.env.RELAYWA_SPLIT_DEPLOYMENT === 'true') {
  const requiredKeys = ['DATABASE_URL','JWT_SECRET','DATA_ENCRYPTION_KEY','GOWA_BASIC_AUTH','ADMIN_BOOTSTRAP_PASSCODE','CORS_ALLOWED_ORIGINS','WHATSAPP_WEBHOOK_SECRET'];
  if (INBOUND_RELAY_MODE !== 'direct') {
    requiredKeys.push('INTERNAL_N8N_SECRET');
    if (!ACTIVE_INBOUND_RELAY_URL) {
      throw new Error('Missing required configuration: ' + (INBOUND_RELAY_MODE === 'nodered' ? 'NODERED_INBOUND_URL' : 'N8N_INBOUND_URL'));
    }
  }
  for (const key of requiredKeys) {
    if (!process.env[key]?.trim()) throw new Error('Missing required configuration: ' + key);
  }
  if (!GOWA_BASE_URL) throw new Error('Missing GOWA URL');
}
if (GOWA_BASE_URL) {
  const url = new URL(GOWA_BASE_URL);
  const privateHost = process.env.GOWA_PRIVATE_HOST;
  if (url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && (process.env.NODE_ENV !== 'production' || url.hostname === privateHost || url.host === process.env.GOWA_HOSTPORT || url.hostname === 'gowa')))) {
    throw new Error('Invalid GOWA transport configuration');
  }
}

export interface AuthedRequest extends Request {
  user?: {
    id: string;
    email: string;
    role: UserRole;
    jti: string;
  };
  authMethod?: 'bearer' | 'cookie';
}

// Local GOWA sandbox state when GOWA_BASE_URL is not configured
export const sandboxPairedDevices = new Map<string, { phone: string }>();

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

// Sliding-window IP rate limiter for authentication endpoints & public widget endpoints
export const ipAuthHits = new Map<string, number[]>();
export const ipWidgetHits = new Map<string, number[]>();

export function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.ip || req.socket.remoteAddress || 'unknown';
}

export function getIpHash(req: Request): string {
  return sha256Hex(`${getClientIp(req)}:${JWT_SECRET.slice(0, 16)}`);
}

export function getUserAgentSummary(req: Request): string {
  const ua = String(req.headers['user-agent'] || 'Unknown Client').slice(0, 120);
  return ua.replace(/[\r\n]/g, ' ');
}

export function authRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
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

export function widgetRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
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

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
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

export function buildCookieString(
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

export function setSessionCookies(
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

export function clearSessionCookies(req: Request, res: Response): void {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', [
    buildCookieString('relaywa_session', '', 0, isSecure, '/'),
    buildCookieString('relaywa_refresh', '', 0, isSecure, '/api/auth'),
  ]);
}

export function signAccessToken(user: { id: string; email: string }, jti: string): string {
  return jwt.sign({ sub: user.id, email: user.email, jti }, JWT_SECRET, {
    algorithm: 'HS256',
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

export async function issueNewSession(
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

export function getGowaContext(): GowaClientContext {
  return {
    baseUrl: GOWA_BASE_URL,
    basicAuth: GOWA_BASIC_AUTH,
  };
}

export async function authMiddleware(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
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
    if (requestedWith !== 'XMLHttpRequest' || (origin && !originMatchesHost && !allowedOrigins.has(origin))) {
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
    tenantScope(userRecord.id, next);
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

export function adminMiddleware(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'ADMIN') {
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  systemScope(next);
}

export function internalSecretMiddleware(req: Request, res: Response, next: NextFunction): void {
  const provided = String(req.headers['x-internal-secret'] || '');
  if (!constantTimeEqualStrings(INTERNAL_N8N_SECRET, provided)) {
    res.status(401).json({ error: 'Unauthorized internal request' });
    return;
  }
  next();
}

export function resolveRequestCurrency(req: Request): SupportedCurrencyCode {
  const explicit = String(
    req.headers['x-currency'] || req.query?.currency || (req.body && (req.body as Record<string, unknown>).currency) || ''
  )
    .trim()
    .toUpperCase();
  if (isValidCurrencyCode(explicit)) {
    return explicit;
  }
  const headerCountry = String(
    req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-country-code'] ||
      req.headers['x-geo-country'] ||
      ''
  ).trim();
  const acceptLanguage = String(req.headers['accept-language'] || '');
  return resolveGeoCurrencyContext({ headerCountry, acceptLanguage }).currencyCode;
}

export function getWidgetScriptSource(): string {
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

  function sendWidgetMessage(text) {
    if (!text) return;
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
      var replyMsg = (res && res.reply_text) ? String(res.reply_text) : (res && res.error ? String(res.error) : 'Thanks for your message.');
      var opts = (res && Array.isArray(res.interactive_options)) ? res.interactive_options : [];
      appendBubble(replyMsg, false, opts);
    })
    .catch(function(){
      appendBubble('Unable to reach chat service right now.', false);
    })
    .finally(function(){
      sendBtn.disabled = false;
    });
  }

  function appendBubble(text, fromUser, interactiveOptions) {
    var wrapper = document.createElement('div');
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = fromUser ? 'flex-end' : 'flex-start';
    wrapper.style.gap = '6px';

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
    wrapper.appendChild(bubble);

    if (!fromUser && Array.isArray(interactiveOptions) && interactiveOptions.length > 0) {
      var optsRow = document.createElement('div');
      optsRow.style.display = 'flex';
      optsRow.style.flexWrap = 'wrap';
      optsRow.style.gap = '6px';
      interactiveOptions.forEach(function(opt) {
        if (!opt || !opt.label) return;
        var chipBtn = document.createElement('button');
        chipBtn.type = 'button';
        chipBtn.textContent = String(opt.label);
        chipBtn.style.padding = '5px 10px';
        chipBtn.style.fontSize = '12px';
        chipBtn.style.fontWeight = '600';
        chipBtn.style.borderRadius = '8px';
        chipBtn.style.border = '1px solid #a7f3d0';
        chipBtn.style.background = '#ecfdf5';
        chipBtn.style.color = '#065f46';
        chipBtn.style.cursor = 'pointer';
        chipBtn.addEventListener('click', function() {
          var siblings = optsRow.querySelectorAll('button');
          siblings.forEach(function(b) { b.disabled = true; b.style.opacity = '0.55'; });
          sendWidgetMessage(String(opt.payload || opt.label));
        });
        optsRow.appendChild(chipBtn);
      });
      wrapper.appendChild(optsRow);
    }

    messagesBox.appendChild(wrapper);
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
    sendWidgetMessage(text);
  });

  root.appendChild(panel);
  root.appendChild(launcher);
  document.body.appendChild(root);
})();`;
}

