import 'dotenv/config';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import QRCode from 'qrcode';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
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
  isValidPlanCode,
  matchKeywordRule,
  sanitizeGowaDeviceId,
  validateDeviceConfigForPlan,
  type KeywordRule,
  type UserRole,
} from './src/lib/quotaRules';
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

// Sliding-window IP rate limiter for authentication endpoints
const ipAuthHits = new Map<string, number[]>();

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

async function startServer() {
  const dbInfo = await initDatabase();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));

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
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'DEVICE_CREATED',
        ipHash: getIpHash(req),
        detail: `Provisioned GOWA device ${gowaDeviceId}.`,
      });

      return res.status(201).json({ device });
    } catch (err: unknown) {
      const e = err as Error & { status?: number };
      console.error('Create device error:', e);
      return res.status(e.status || 502).json({ error: e.message || 'Failed to register device' });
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

      const authResult = await consumeMessageQuota(
        device.gowa_device_id,
        senderPhone,
        messageText,
        idempotencyKey || undefined
      );
      if (!authResult.allowed) {
        if (authResult.reason === 'NO_MATCHING_RULE') {
          return res.json({
            allowed: false,
            reason: 'NO_MATCHING_RULE',
            route_used: 'none',
            matched_trigger: null,
            reply_text: 'No matching keyword rule (AI Agent disabled on Free tier — zero quota consumed).',
            remaining_quota: authResult.remaining_quota ?? 0,
          });
        }
        const status = authResult.reason === 'QUOTA_EXCEEDED' ? 429 : 402;
        const reasonMessage =
          authResult.reason === 'QUOTA_EXCEEDED'
            ? 'Monthly message quota exceeded. Request a higher plan to resume automated replies.'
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
        deduplicated: Boolean(authResult.deduplicated),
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
    console.log(
      `RelayWA server running on http://0.0.0.0:${PORT} (db=${dbInfo.engine}, ssl=${dbInfo.sslActive})`
    );
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
