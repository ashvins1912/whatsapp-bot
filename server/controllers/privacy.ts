import express from 'express';
import { authMiddleware, getIpHash, type AuthedRequest } from '../runtime';
import { recordSecurityEvent } from '../db';
import {
  clearOwnerTakeover,
  clearTenantEncryptionKey,
  decryptForTenant,
  encryptForTenant,
  getTenantPrivacyStatus,
  recordOwnerTakeover,
  setTenantEncryptionKey,
  unassignBotFromChat,
  updateTenantPrivacySettings,
} from '../services/privacyStateStore';
import {
  assignAndOptionallyReply,
  assignAndReplyAllPending,
} from '../services/botHandoff';
import { PRIVACY_DISCLOSURE_COPY, SELF_CHAT_COMMAND_GUIDE } from '../../src/lib/privacyCrypto';
import {
  clearTenantContextGraph,
  getContextGraphSnapshot,
} from '../services/contextGraphStore';

export function registerPrivacyRoutes(app: express.Express) {
  app.get('/api/privacy/settings', authMiddleware, (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    return res.json({
      status: getTenantPrivacyStatus(tenantKey),
      disclosure: PRIVACY_DISCLOSURE_COPY,
      commands: SELF_CHAT_COMMAND_GUIDE,
    });
  });

  app.put('/api/privacy/settings', authMiddleware, async (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    const body = (req.body || {}) as Record<string, unknown>;
    const status = updateTenantPrivacySettings(tenantKey, {
      ...(typeof body.autoReplyEnabled === 'boolean'
        ? { autoReplyEnabled: body.autoReplyEnabled }
        : {}),
      ...(typeof body.autoPauseOnOwnerReply === 'boolean'
        ? { autoPauseOnOwnerReply: body.autoPauseOnOwnerReply }
        : {}),
      ...(typeof body.ownerTakeoverCooldownMinutes === 'number'
        ? { ownerTakeoverCooldownMinutes: body.ownerTakeoverCooldownMinutes }
        : {}),
      ...(typeof body.autoAssignUnansweredEnabled === 'boolean'
        ? { autoAssignUnansweredEnabled: body.autoAssignUnansweredEnabled }
        : {}),
      ...(typeof body.autoAssignAfterMinutes === 'number'
        ? { autoAssignAfterMinutes: body.autoAssignAfterMinutes }
        : {}),
      ...(typeof body.zeroPlaintextLogs === 'boolean'
        ? { zeroPlaintextLogs: body.zeroPlaintextLogs }
        : {}),
    });

    await recordSecurityEvent({
      userId: req.user!.id,
      eventType: 'PRIVACY_SETTINGS_UPDATED',
      ipHash: getIpHash(req),
      detail: `Auto-reply ${status.autoReplyEnabled ? 'ON' : 'OFF'}, auto-assign ${status.autoAssignUnansweredEnabled ? `ON (${status.autoAssignAfterMinutes}m)` : 'OFF'}, owner-takeover pause ${status.autoPauseOnOwnerReply ? 'ON' : 'OFF'} (${status.ownerTakeoverCooldownMinutes}m).`,
    }).catch(() => {});

    return res.json({ status });
  });

  app.post('/api/privacy/key', authMiddleware, async (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
    try {
      const status = setTenantEncryptionKey(tenantKey, passphrase);
      await recordSecurityEvent({
        userId: req.user!.id,
        eventType: 'E2E_KEY_UPDATED',
        ipHash: getIpHash(req),
        detail: `Custom AES-256-GCM key active (fingerprint ${status.encryption.fingerprint}, ${status.encryption.strengthLabel}).`,
      }).catch(() => {});
      return res.json({ status });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid encryption key.';
      return res.status(400).json({ error: msg });
    }
  });

  app.delete('/api/privacy/key', authMiddleware, async (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    const status = clearTenantEncryptionKey(tenantKey);
    await recordSecurityEvent({
      userId: req.user!.id,
      eventType: 'E2E_KEY_CLEARED',
      ipHash: getIpHash(req),
      detail: 'Custom AES-256-GCM encryption key cleared from active memory.',
    }).catch(() => {});
    return res.json({ status });
  });

  app.post('/api/privacy/test-roundtrip', authMiddleware, (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    try {
      const sample = `privacy-check:${Date.now()}`;
      const sealed = encryptForTenant(tenantKey, sample);
      const opened = decryptForTenant(tenantKey, sealed);
      const status = getTenantPrivacyStatus(tenantKey);
      return res.json({
        ok: opened === sample,
        algorithm: status.encryption.algorithm,
        fingerprint: status.encryption.fingerprint,
        grover_margin_bits: status.encryption.groverMarginBits,
        envelope_preview: `${sealed.slice(0, 28)}…`,
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Encryption key is not active.',
      });
    }
  });

  app.post('/api/privacy/takeover', authMiddleware, (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    const action = req.body?.action === 'resume' ? 'resume' : 'pause';
    const scopeKey = String(req.body?.scope_key || 'assistant').trim().slice(0, 120);
    const contactKey = String(req.body?.contact_key || '').trim().slice(0, 120);
    const reason = req.body?.reason === 'manual_pause' ? 'manual_pause' : 'owner_replied';
    const cooldownMinutes =
      typeof req.body?.cooldown_minutes === 'number' ? req.body.cooldown_minutes : undefined;

    if (!contactKey) {
      return res.status(400).json({ error: 'contact_key is required.' });
    }

    if (action === 'resume') {
      clearOwnerTakeover(tenantKey, scopeKey, contactKey);
    } else {
      recordOwnerTakeover(tenantKey, scopeKey, contactKey, { reason, cooldownMinutes });
    }

    return res.json({ status: getTenantPrivacyStatus(tenantKey) });
  });

  app.post('/api/privacy/assign', authMiddleware, async (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    const body = (req.body || {}) as Record<string, unknown>;
    const action = String(body.action || 'assign');
    const rawScope = String(body.scope_key || '').trim().slice(0, 120);
    const rawContact = String(body.contact_key || '').trim().slice(0, 40);
    const contactDigits = rawContact.replace(/\D/g, '');
    const durationMinutes =
      typeof body.duration_minutes === 'number' && Number.isFinite(body.duration_minutes)
        ? body.duration_minutes
        : undefined;

    if (action === 'assign_all') {
      const batch = await assignAndReplyAllPending({
        tenantKey,
        scopeKey: rawScope || undefined,
        maxBatch: 10,
      });
      return res.json({
        status: getTenantPrivacyStatus(tenantKey),
        batch,
      });
    }

    if (!contactDigits || contactDigits.length < 7 || contactDigits.length > 15) {
      return res.status(400).json({ error: 'Enter a valid contact phone number (7–15 digits).' });
    }
    const scopeKey = rawScope || 'assistant';

    if (action === 'unassign') {
      unassignBotFromChat(tenantKey, scopeKey, contactDigits);
      return res.json({ status: getTenantPrivacyStatus(tenantKey) });
    }

    const mode = body.mode === 'reply_and_new' || action === 'reply_now' ? 'reply_and_new' : 'new_only';
    const result = await assignAndOptionallyReply({
      tenantKey,
      scopeKey,
      contactKey: contactDigits,
      mode,
      durationMinutes,
      assignedBy: 'dashboard',
    });

    return res.json({
      status: getTenantPrivacyStatus(tenantKey),
      result,
    });
  });

  app.get('/api/privacy/context-graph', authMiddleware, (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    return res.json({ graph: getContextGraphSnapshot(tenantKey) });
  });

  app.delete('/api/privacy/context-graph', authMiddleware, (req: AuthedRequest, res) => {
    const tenantKey = `user:${req.user!.id}`;
    const graph = clearTenantContextGraph(tenantKey);
    return res.json({ graph });
  });
}
