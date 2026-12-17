import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createUserWithFreeSubscription, findUserByEmail, findUserById, getSubscriptionByUserId, hasAnyAdmin, isSessionActiveByJti, recordFailedLoginAttempt, recordSecurityEvent, resetLoginAttempts, revokeSessionByJti, rotateRefreshSession, upsertSupabaseUser } from '../db';
import { constantTimeDummyVerify, constantTimeEqualStrings, hashPasswordScrypt, verifyPasswordHash } from '../crypto';
import { getSupabaseServerConfig, verifySupabaseAccessToken } from '../supabaseAuth';
import { computeLockoutRemainingSeconds, validatePasswordStrength } from '../../src/lib/securityRules';

import { JWT_SECRET, REFRESH_TOKEN_TTL_SECONDS, JWT_ISSUER, JWT_AUDIENCE, type AuthedRequest, getIpHash, authRateLimitMiddleware, parseCookies, setSessionCookies, clearSessionCookies, signAccessToken, issueNewSession, authMiddleware } from '../runtime';

export function registerAuthRoutes(app: express.Express) {
  app.get('/api/auth/admin-status', async (_req, res) => {
    try {
      const configured = await hasAnyAdmin();
      return res.json({ admin_configured: configured });
    } catch (err) {
      console.error('Admin status error:', err);
      return res.status(500).json({ error: 'Failed to check admin setup status.' });
    }
  });

  app.get('/api/auth/providers', (_req, res) => {
    const cfg = getSupabaseServerConfig();
    return res.json({
      supabase_enabled: cfg.enabled,
      supabase_url: cfg.enabled ? cfg.url : '',
      supabase_anon_key: cfg.enabled ? cfg.anonKey : '',
    });
  });

  app.post('/api/auth/supabase-session', authRateLimitMiddleware, async (req, res) => {
    const cfg = getSupabaseServerConfig();
    if (!cfg.enabled) {
      return res.status(503).json({
        error: 'Supabase authentication is not configured on this server.',
        code: 'SUPABASE_NOT_CONFIGURED',
      });
    }

    const authHeader = String(req.headers.authorization || '');
    const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const accessToken = String(req.body?.access_token || headerToken || '').trim();
    const overrideName = String(req.body?.name || '').trim().slice(0, 120);

    if (!accessToken) {
      return res.status(400).json({ error: 'Supabase access token is required.' });
    }

    const ipHash = getIpHash(req);

    try {
      const identity = await verifySupabaseAccessToken(accessToken, cfg);
      const synced = await upsertSupabaseUser({
        supabaseUid: identity.uid,
        email: identity.email,
        name: overrideName.length >= 2 ? overrideName : identity.name,
        emailVerified: identity.emailVerified,
      });

      const token = await issueNewSession(req, res, {
        id: synced.user.id,
        email: synced.user.email,
      });

      await recordSecurityEvent({
        userId: synced.user.id,
        eventType: synced.isNew ? 'SUPABASE_REGISTER_SUCCESS' : 'SUPABASE_LOGIN_SUCCESS',
        ipHash,
        detail: synced.isNew
          ? 'Workspace provisioned via Supabase Auth with FREE subscription and revocable session.'
          : 'Workspace authenticated via Supabase Auth and revocable session issued.',
      });

      return res.status(synced.isNew ? 201 : 200).json({
        token,
        user: synced.user,
        subscription: synced.subscription,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'SUPABASE_NOT_CONFIGURED') {
        return res.status(503).json({
          error: 'Supabase authentication is not configured on this server.',
          code: 'SUPABASE_NOT_CONFIGURED',
        });
      }
      if (msg === 'SUPABASE_EMAIL_UNVERIFIED_CONFLICT') {
        return res.status(409).json({
          error:
            'Please confirm your email address in Supabase before linking this existing workspace account.',
          code: 'SUPABASE_EMAIL_UNVERIFIED_CONFLICT',
        });
      }
      return res.status(401).json({
        error: 'Invalid or expired Supabase authentication session.',
        code: 'INVALID_SUPABASE_TOKEN',
      });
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

      if (user.password_hash.startsWith('supabase:')) {
        return res.status(401).json({
          error: 'This workspace account uses Supabase Sign In. Please sign in with Supabase.',
          code: 'USE_SUPABASE_AUTH',
        });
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


}
