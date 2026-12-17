import 'dotenv/config';
import express, { type Request } from 'express';
import { cancelPlanRequest, countUserDevices, createPlanRequest, getSubscriptionByUserId, listActiveUserSessions, listAllPlanRequestsForAdmin, listAllTenantsForAdmin, listSecurityEvents, listUserPlanRequests, recordSecurityEvent, reviewPlanRequest, revokeOtherUserSessions, updateSubscriptionPlan } from '../db';
import { PLAN_DEFINITIONS, isValidPlanCode } from '../../src/lib/quotaRules';
import { isValidUuid } from '../../src/lib/securityRules';

import { type AuthedRequest, getIpHash, authMiddleware, adminMiddleware } from '../runtime';

export function registerTenantRoutes(app: express.Express, dbInfo: {engine: string, sslActive: boolean}) {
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
          db_engine: dbInfo.engine === 'postgres' ? 'Cloud Database' : 'Local Database',
          db_ssl_active: dbInfo.sslActive,
          field_encryption: 'Bank-Grade Data Lock (Active)',
          key_management: process.env.DATA_ENCRYPTION_KEY
            ? 'Dedicated Security Key Active'
            : 'Automatic Session Key Active',
          password_kdf: 'Protected Password Vault',
          session_model: 'Auto-Refreshing Private Sign-In',
          transport_tls: isSecure,
          brute_force_lockout: '5-Try Sign-In Lock Protection',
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


}
